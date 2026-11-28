// MBIRA VST3 — processor + edit controller + plugin factory entry.
//
// Minimal Steinberg VST3 instrument: one stereo output bus, one event input
// bus, no editor. Host note on/off + instrument switches are pushed to a
// thread-safe queue in process() and evaluated on the AUDIO thread (before
// rendering) via EventBridge::drain(). All JS DSP work therefore runs on the
// audio thread alongside elem::Runtime<float>::process() — this avoids touching
// the choc QuickJS context / elem graph from two threads (which silently dropped
// voices).
//
// An "Instrument" parameter (0 = dzaVadzimu, 1 = nyunga-nyunga) lets the host
// switch the loaded instrument; the processor reads it in process() and pushes a
// LoadInstrument event (mirrors the standalone's instrument.select path). The two
// instruments are embedded in the binary, so no filesystem access is required.
#include "mbira_cids.h"
#include "mbira_engine.h"
#include "dsp_bundle.h"

#include "public.sdk/source/main/pluginfactory.h"
#include "public.sdk/source/vst/vstaudioeffect.h"
#include "public.sdk/source/vst/vsteditcontroller.h"
#include "pluginterfaces/vst/ivstevents.h"
#include "pluginterfaces/vst/ivstprocesscontext.h"
#include "pluginterfaces/vst/ivstparameterchanges.h"
#include "pluginterfaces/base/ibstream.h"

#include <chrono>
#include <cmath>
#include <map>

using namespace Steinberg;
using namespace Steinberg::Vst;

#define MBIRA_TRACE() (getenv("MBIRA_TRACE") != nullptr)

// Param ids + normalized<->DSP value mapping (shared with the smoke host,
// which must address the same ids).
#include "mbira_params.h"
using namespace MbiraVst3;

// Embedded instrument JSON by index (0 = dzaVadzimu, 1 = nyunga-nyunga).
static std::string jsonForInstrument (int idx) {
  return idx == 1 ? getMbiraNyungaJson () : getMbiraDzaJson ();
}

// Fixed write order for the DSP params in the state chunk (deterministic, and
// the same list the controller restores from).
static const char* const kStateParamOrder[] = {
  "macro.resonance", "macro.buzz", "macro.brightness", "master", "voices.max",
};

// ---------------------------------------------------------------------------
// State chunk ('MBST' v1): instrument index + {path,value} param pairs.
// Shared by the processor (setState/getState) and the controller
// (setComponentState), so a restored chunk agrees everywhere. A v1 chunk with
// nParams = 0 (older saves) is still valid and just keeps DSP defaults.

struct MbiraStateData {
  int32 inst = 0;
  std::map<std::string, float> params;
};

static tresult readMbiraState (IBStream* state, MbiraStateData& out) {
  if (!state) return kInvalidArgument;
  uint32 magic = 0; int32 version = 0;
  if (state->read (&magic, sizeof (magic)) != kResultOk) return kResultFalse;
  if (magic != 0x4D425354) return kResultFalse;
  if (state->read (&version, sizeof (version)) != kResultOk) return kResultFalse;
  if (version != 1) return kResultFalse;
  int32 inst = 0;
  if (state->read (&inst, sizeof (inst)) != kResultOk) return kResultFalse;
  if (inst != 0 && inst != 1) return kResultFalse;
  int32 nParams = 0;
  if (state->read (&nParams, sizeof (nParams)) != kResultOk) return kResultFalse;
  if (nParams < 0 || nParams > 1024) return kResultFalse;  // sanity
  for (int32 p = 0; p < nParams; ++p) {
    int32 pathLen = 0; float value = 0.f;
    if (state->read (&pathLen, sizeof (pathLen)) != kResultOk || pathLen < 0 || pathLen > 4096) return kResultFalse;
    std::vector<char> buf ((size_t) pathLen);
    if (pathLen > 0 && state->read (buf.data (), pathLen) != kResultOk) return kResultFalse;
    if (state->read (&value, sizeof (value)) != kResultOk) return kResultFalse;
    out.params[std::string (buf.data (), (size_t) pathLen)] = value;
  }
  out.inst = inst;
  return kResultOk;
}

// ---------------------------------------------------------------------------
// Processor

class MbiraProcessor : public AudioEffect {
public:
  static FUnknown* createInstance (void*) { return (IAudioProcessor*) new MbiraProcessor; }

  MbiraProcessor () {
    setControllerClass (kMbiraControllerUID);
    // Host-facing DSP param state, seeded with the DSP defaults so a chunk
    // saved before any automation round-trips the same values it was given.
    dspState["macro.resonance"] = 0.5f;
    dspState["macro.buzz"] = 0.5f;
    dspState["macro.brightness"] = 0.5f;
    dspState["master"] = 1.0f;
    dspState["voices.max"] = 64.0f;
  }
  ~MbiraProcessor () override { teardownEngine (); }

  tresult PLUGIN_API initialize (FUnknown* context) override {
    if (AudioEffect::initialize (context) != kResultOk) return kResultFalse;
    addAudioOutput (STR16 ("Stereo Out"), SpeakerArr::kStereo);
    addEventInput (STR16 ("Event In"), 1);
    return kResultOk;
  }

  tresult PLUGIN_API terminate () override {
    teardownEngine ();
    return AudioEffect::terminate ();
  }

  tresult PLUGIN_API setActive (TBool state) override {
    if (state) {
      if (!ensureEngine ()) return kResultFalse;
      bridge.start (engine.get ());
    } else {
      bridge.stop ();
    }
    return AudioEffect::setActive (state);
  }

  tresult PLUGIN_API setupProcessing (ProcessSetup& newSetup) override {
    if (newSetup.symbolicSampleSize != kSample32) return kResultFalse;
    processSetup.sampleRate = newSetup.sampleRate;
    processSetup.maxSamplesPerBlock = newSetup.maxSamplesPerBlock;    processSetup.symbolicSampleSize = kSample32;
    // Engine already built with this SR/BS? else rebuild on next activate.
    if (engine && (engine->sampleRate != newSetup.sampleRate ||
                   (int) engine->blockSize != newSetup.maxSamplesPerBlock))
      teardownEngine ();
    return kResultOk;
  }

  tresult PLUGIN_API canProcessSampleSize (int32 symbolicSampleSize) override {
    return symbolicSampleSize == kSample32 ? kResultTrue : kResultFalse;
  }

  tresult PLUGIN_API process (ProcessData& data) override {
    if (!engine) return kResultFalse;

    // Host parameter automation. The Instrument param routes to a LoadInstrument
    // event; every DSP param goes through the same __mbira.setParam path the
    // standalone UI uses, evaluated on the audio thread via the bridge. Each
    // id keeps a last-sent value so a host re-posting unchanged automation
    // every block does not rebuild the JS graph hundreds of times per second.
    if (data.inputParameterChanges) {
      int32 nParams = data.inputParameterChanges->getParameterCount ();
      for (int32 pi = 0; pi < nParams; ++pi) {
        auto* pq = data.inputParameterChanges->getParameterData (pi);
        if (!pq) continue;
        int32 nPoints = pq->getPointCount ();
        if (nPoints <= 0) continue;
        Vst::ParamValue v = 0.0; int32 off = 0;
        if (pq->getPoint (nPoints - 1, off, v) != kResultOk) continue;
        Vst::ParamID id = pq->getParameterId ();
        if (id == kInstrumentParamId) {
          MbiraEvent ev; ev.kind = MbiraEvent::LoadInstrument;
          ev.text = (v < 0.5) ? getMbiraDzaJson () : getMbiraNyungaJson ();
          currentInstrument = (v < 0.5) ? 0 : 1;
          pendingInstrument = currentInstrument;
          bridge.push (ev);
          continue;
        }
        const char* path = MbiraVst3::jsPathFor (id);
        if (!path) continue;
        float dspv = (float) MbiraVst3::dspValueFor (id, v);
        auto last = lastSent.find (id);
        if (last != lastSent.end () && std::fabs ((double) last->second - dspv) < 1e-4) continue;
        lastSent[id] = dspv;
        dspState[path] = dspv;
        MbiraEvent ev; ev.kind = MbiraEvent::DspParam; ev.name = path; ev.value = dspv;
        bridge.push (ev);
        if (MBIRA_TRACE ()) fprintf (stderr, "[mbira-vst3] param %s = %g\n", path, dspv);
      }
    }

    // Queue note events for the audio-thread drain (JS runs on the audio thread).
    if (data.inputEvents) {
      int32 n = data.inputEvents->getEventCount ();
      for (int32 i = 0; i < n; ++i) {
        MbiraEvent ev;
        Vst::Event e;
        if (data.inputEvents->getEvent (i, e) != kResultOk) continue;
        if (e.type == Event::kNoteOnEvent && e.noteOn.velocity > 0.f) {
          ev.kind = MbiraEvent::NoteOn; ev.note = e.noteOn.pitch; ev.vel = (int) (e.noteOn.velocity * 127.f + 0.5f);
          bridge.push (ev);
        } else if (e.type == Event::kNoteOffEvent ||
                   (e.type == Event::kNoteOnEvent && e.noteOn.velocity == 0.f)) {
          ev.kind = MbiraEvent::NoteOff; ev.note = e.type == Event::kNoteOffEvent ? e.noteOff.pitch : e.noteOn.pitch;
          bridge.push (ev);
        }
      }
    }

    // Drain queued host events (note on/off, instrument switches) and evaluate
    // them on the AUDIO thread, so all JS graph work happens on the same thread
    // that renders. Must run before processAudio().
    bridge.drain (engine.get ());

    const int32 numFrames = data.numSamples;
    if (numFrames <= 0) return kResultOk;
    auto* outs = data.outputs;
    if (!outs || outs->numChannels <= 0) return kResultOk;

    const size_t nch = (size_t) std::min (outs->numChannels, 2);
    // deinterleave into scratch planes, render, interleave back
    planesScratch.assign (nch * (size_t) numFrames, 0.0f);
    float* chans[2] { planesScratch.data (), planesScratch.data () + numFrames };
    engine->processAudio (chans, nch, (size_t) numFrames);

    for (int32 c = 0; c < outs->numChannels; ++c) {
      float* dst = outs->channelBuffers32[c];
      if ((size_t) c < nch) {
        const float* src = planesScratch.data () + (size_t) c * (size_t) numFrames;
        memcpy (dst, src, sizeof (float) * numFrames);
      } else {
        memset (dst, 0, sizeof (float) * numFrames);
      }
    }
    return kResultOk;
  }

  tresult PLUGIN_API getState (IBStream* state) override {
    if (!state) return kInvalidArgument;
    // Chunk: magic 'MBST', version 1, instrument index, then a param-pair list
    // {int32 pathLen, bytes, float value} for every host-facing DSP param, in
    // kStateParamOrder order. Chunks written with nParams = 0 (older saves)
    // remain readable and keep the DSP defaults.
    uint32 magic = 0x4D425354; int32 version = 1; int32 inst = currentInstrument;
    if (state->write (&magic, sizeof (magic)) != kResultOk) return kResultFalse;
    if (state->write (&version, sizeof (version)) != kResultOk) return kResultFalse;
    if (state->write (&inst, sizeof (inst)) != kResultOk) return kResultFalse;
    int32 nParams = (int32) (sizeof (kStateParamOrder) / sizeof (kStateParamOrder[0]));
    if (state->write (&nParams, sizeof (nParams)) != kResultOk) return kResultFalse;
    for (const char* path : kStateParamOrder) {
      int32 len = (int32) strlen (path);
      float value = 0.f;
      auto it = dspState.find (path);
      if (it != dspState.end ()) value = it->second;
      if (state->write (&len, sizeof (len)) != kResultOk) return kResultFalse;
      if (len > 0 && state->write ((void*) path, len) != kResultOk) return kResultFalse;
      if (state->write (&value, sizeof (value)) != kResultOk) return kResultFalse;
    }
    return kResultOk;
  }

  tresult PLUGIN_API setState (IBStream* state) override {
    if (!state) return kInvalidArgument;
    MbiraStateData parsed;
    tresult rc = readMbiraState (state, parsed);
    if (rc != kResultOk) return rc;
    // Queue the instrument load FIRST (drain() is FIFO, so the voice pool is
    // rebuilt before the params below are applied — the recall order). If the
    // engine is not built yet the events stay queued and the instrument wins
    // over the default queued by ensureEngine() via pendingInstrument.
    currentInstrument = parsed.inst;
    pendingInstrument = parsed.inst;
    MbiraEvent ev; ev.kind = MbiraEvent::LoadInstrument; ev.text = jsonForInstrument (parsed.inst);
    bridge.push (ev);
    // Then the DSP params the chunk carries. Unknown paths are skipped so a
    // newer save still loads on an older build.
    for (auto& kv : parsed.params) {
      Vst::ParamID id = MbiraVst3::paramForJsPath (kv.first.c_str ());
      if (id == kUnknownParamId) {
        if (MBIRA_TRACE ()) fprintf (stderr, "[mbira-vst3] setState: skipping unknown param %s\n", kv.first.c_str ());
        continue;
      }
      dspState[kv.first] = kv.second;
      lastSent[id] = kv.second;
      MbiraEvent pe; pe.kind = MbiraEvent::DspParam; pe.name = kv.first; pe.value = kv.second;
      bridge.push (pe);
    }
    if (MBIRA_TRACE ()) fprintf (stderr, "[mbira-vst3] setState: instrument=%d params=%d\n", parsed.inst, (int) parsed.params.size ());
    return kResultOk;
  }
  uint32 PLUGIN_API getTailSamples () override { return kNoTail; }

private:
  bool ensureEngine () {
    if (engine) return true;
    double sr = processSetup.sampleRate > 0 ? processSetup.sampleRate : 48000.0;
    int32 bs = processSetup.maxSamplesPerBlock > 0 ? processSetup.maxSamplesPerBlock : 256;
    engine = std::make_unique<Engine> (sr, (int) bs);
    if (!engine->loadBundleFromString (getMbiraBundleJs ())) {
      fprintf (stderr, "[mbira-vst3] ERROR: %s\n", engine->lastError.c_str ());
      engine.reset ();
      return false;
    }
    // Queue the pending instrument (default dzaVadzimu unless setState/automation
    // selected one before activation) to the bridge, exactly like a runtime
    // instrument switch. It is evaluated on the audio thread in the first
    // process()'s drain(), ahead of any note-on, so the voice pool is always
    // rebuilt before the first note strikes.
    {
      MbiraEvent ev; ev.kind = MbiraEvent::LoadInstrument; ev.text = jsonForInstrument (pendingInstrument);
      bridge.push (ev);
    }
    // Then re-apply the host-facing DSP params to the fresh engine (first
    // activation after setState, or a sample-rate/blockSize rebuild): same
    // FIFO order as setState — instrument first, params after.
    for (const char* path : kStateParamOrder) {
      auto it = dspState.find (path);
      if (it == dspState.end ()) continue;
      MbiraEvent ev; ev.kind = MbiraEvent::DspParam; ev.name = path; ev.value = it->second;
      bridge.push (ev);
      lastSent[MbiraVst3::paramForJsPath (path)] = it->second;
    }
    if (MBIRA_TRACE ()) fprintf (stderr, "[mbira-vst3] engine up: sr=%.0f bs=%d\n", sr, (int) bs);
    return true;
  }

  void teardownEngine () {
    bridge.stop ();
    engine.reset ();
  }

  std::unique_ptr<Engine> engine;
  EventBridge bridge;
  std::vector<float> planesScratch;
  ProcessSetup processSetup {};
  int currentInstrument = 0;  // last known loaded instrument index (state round-trip)
  int pendingInstrument = 0;  // instrument to load on the next engine build
  // Host-facing DSP params: last value sent to the engine per ParamID (so a
  // host re-posting unchanged automation does not re-render per block) and the
  // full value map the state chunk persists.
  std::map<Vst::ParamID, float> lastSent;
  std::map<std::string, float> dspState;
};

// ---------------------------------------------------------------------------
// Edit controller (no editor; owns the Instrument parameter)

class MbiraController : public EditController {
public:
  static FUnknown* createInstance (void*) { return (IEditController*) new MbiraController; }

  tresult PLUGIN_API initialize (FUnknown* context) override {
    if (EditController::initialize (context) != kResultOk) return kResultFalse;
    // Same order as the tables in getParameterInfo below (index-driven).
    // Defaults match the DSP: macros 0.5, master unity (1.0), voices.max 64.
    parameters.addParameter (STR16 ("Instrument"), STR16 ("Inst"), 1, 0.0,
                             Vst::ParameterInfo::kCanAutomate, kInstrumentParamId);
    parameters.addParameter (STR16 ("Resonance"), STR16 ("Macro"), 0, 0.5,
                             Vst::ParameterInfo::kCanAutomate, kMacroResonanceParamId);
    parameters.addParameter (STR16 ("Buzz"), STR16 ("Macro"), 0, 0.5,
                             Vst::ParameterInfo::kCanAutomate, kMacroBuzzParamId);
    parameters.addParameter (STR16 ("Brightness"), STR16 ("Macro"), 0, 0.5,
                             Vst::ParameterInfo::kCanAutomate, kMacroBrightnessParamId);
    parameters.addParameter (STR16 ("Master"), STR16 ("Fader"), 0, 1.0,
                             Vst::ParameterInfo::kCanAutomate, kMasterParamId);
    parameters.addParameter (STR16 ("Voices Max"), STR16 ("Pool"), 56, 1.0,
                             Vst::ParameterInfo::kCanAutomate, kVoicesMaxParamId);
    return kResultOk;
  }

  tresult PLUGIN_API getParameterInfo (int32 paramIndex, Vst::ParameterInfo& info) override {
    static const Vst::ParamID kParamIds[] = { kInstrumentParamId, kMacroResonanceParamId, kMacroBuzzParamId,
                                              kMacroBrightnessParamId, kMasterParamId, kVoicesMaxParamId };
    static const int32 kParamSteps[] = { 1, 0, 0, 0, 0, 56 };
    static const Vst::ParamValue kParamDefaults[] = { 0.0, 0.5, 0.5, 0.5, 1.0, 1.0 };
    static const int32 kParamCount = (int32) (sizeof (kParamIds) / sizeof (kParamIds[0]));
    if (paramIndex < 0 || paramIndex >= kParamCount) return kResultFalse;
    memset (&info, 0, sizeof (info));
    info.id = kParamIds[paramIndex];
    info.flags = Vst::ParameterInfo::kCanAutomate;
    info.stepCount = kParamSteps[paramIndex];
    info.defaultNormalizedValue = kParamDefaults[paramIndex];
    switch (paramIndex) {
      case 0: strcpy16 (info.title, STR16 ("Instrument")); strcpy16 (info.shortTitle, STR16 ("Inst")); break;
      case 1: strcpy16 (info.title, STR16 ("Resonance")); strcpy16 (info.shortTitle, STR16 ("Res")); break;
      case 2: strcpy16 (info.title, STR16 ("Buzz")); strcpy16 (info.shortTitle, STR16 ("Buz")); break;
      case 3: strcpy16 (info.title, STR16 ("Brightness")); strcpy16 (info.shortTitle, STR16 ("Bri")); break;
      case 4: strcpy16 (info.title, STR16 ("Master")); strcpy16 (info.shortTitle, STR16 ("Mst")); break;
      case 5: strcpy16 (info.title, STR16 ("Voices Max")); strcpy16 (info.shortTitle, STR16 ("Vmx")); break;
    }
    return kResultOk;
  }

  tresult PLUGIN_API getParamStringByValue (Vst::ParamID id, Vst::ParamValue value, Vst::String128 string) override {
    if (id == kInstrumentParamId) {
      strcpy16 (string, value < 0.5 ? STR16 ("dzaVadzimu") : STR16 ("nyunga-nyunga"));
      return kResultOk;
    }
    // voices.max shows its integer value; the 0..1 params show a percentage.
    char buf[16] = {};
    if (id == kVoicesMaxParamId)
      snprintf (buf, sizeof (buf), "%d", (int) MbiraVst3::dspValueFor (id, value));
    else
      snprintf (buf, sizeof (buf), "%d%%", (int) std::lround (value * 100.0));
    for (size_t i = 0; i <= strlen (buf); ++i) string[i] = (Steinberg::char16) buf[i]; // includes the NUL
    return kResultOk;
  }

  // Hosts hand the component state (processor->getState chunk) to the controller
  // so the automation parameters agree with the restored engine state.
  tresult PLUGIN_API setComponentState (IBStream* state) override {
    if (!state) return kInvalidArgument;
    MbiraStateData parsed;
    if (readMbiraState (state, parsed) != kResultOk) return kResultFalse;
    setParamNormalized (kInstrumentParamId, (Vst::ParamValue) parsed.inst);
    for (auto& kv : parsed.params) {
      Vst::ParamID id = MbiraVst3::paramForJsPath (kv.first.c_str ());
      if (id == kUnknownParamId) continue;
      setParamNormalized (id, MbiraVst3::normalizedFor (id, kv.second));
    }
    return kResultOk;
  }
};

// ---------------------------------------------------------------------------
// Plugin factory

BEGIN_FACTORY_DEF ("MBIRA", "https://github.com/mbira", "mailto:mbira@example.com")

DEF_CLASS2 (INLINE_UID_FROM_FUID (kMbiraProcessorUID),
            PClassInfo::kManyInstances,
            kVstAudioEffectClass,
            "MBIRA",
            Vst::kDistributable,
            "Instrument|Synth",
            "1.0.0",
            kVstVersionString,
            MbiraProcessor::createInstance)

DEF_CLASS2 (INLINE_UID_FROM_FUID (kMbiraControllerUID),
            PClassInfo::kManyInstances,
            kVstComponentControllerClass,
            "MBIRA Controller",
            0,
            "",
            "1.0.0",
            kVstVersionString,
            MbiraController::createInstance)

END_FACTORY
