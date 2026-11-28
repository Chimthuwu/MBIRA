// MBIRA VST3 — offline smoke test host.
// Loads the built MBIRA.vst3 DLL directly (no full hosting layer), creates the
// component, sends a note-on, processes audio and asserts a non-silent output.
// Also switches instruments mid-run (Instrument parameter change + a new note-on)
// to exercise the LoadInstrument path end-to-end.
#include "pluginterfaces/base/ipluginbase.h"
#include "pluginterfaces/base/ibstream.h"
#include "pluginterfaces/vst/ivstcomponent.h"
#include "pluginterfaces/vst/ivsteditcontroller.h"
#include "pluginterfaces/vst/ivstprocesscontext.h"
#include "pluginterfaces/vst/ivstevents.h"
#include "pluginterfaces/vst/ivstaudioprocessor.h"
#include "public.sdk/source/vst/hosting/eventlist.h"
#include "public.sdk/source/vst/hosting/parameterchanges.h"

#include "mbira_params.h"

#include <windows.h>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <map>
#include <string>
#include <vector>

using namespace Steinberg;
using namespace Steinberg::Vst;

typedef IPluginFactory* (PLUGIN_API* GetPluginFactoryFunc) ();

// Instrument parameter id — must match MbiraPlugin.cpp (0 = dzaVadzimu, 1 = nyunga-nyunga).
static const Vst::ParamID kInstParam = MbiraVst3::kInstrumentParamId;
// DSP params exercised by the automation phases below.
static const Vst::ParamID kMasterParam = MbiraVst3::kMasterParamId;
static const Vst::ParamID kVoicesMaxParam = MbiraVst3::kVoicesMaxParamId;

// Minimal in-memory IBStream (getState writes into it; no SDK MemoryStream
// dependency — the smoke host links pluginterfaces + sdk_hosting only).
class ChunkStream : public IBStream {
public:
  std::vector<char> data;
  size_t pos = 0;

  uint32 PLUGIN_API addRef () override { return ++refs; }
  uint32 PLUGIN_API release () override { uint32 r = --refs; if (r == 0) delete this; return r; }
  tresult PLUGIN_API queryInterface (const TUID iid, void** obj) override {
    if (std::memcmp (iid, IBStream::iid, sizeof (TUID)) == 0 ||
        std::memcmp (iid, FUnknown::iid, sizeof (TUID)) == 0) {
      *obj = (IBStream*) this; addRef (); return kResultOk;
    }
    *obj = nullptr; return kNoInterface;
  }
  tresult PLUGIN_API read (void* buffer, int32 numBytes, int32* numBytesRead) override {
    if (numBytesRead) *numBytesRead = 0;
    if (!buffer || numBytes < 0) return kInvalidArgument;
    int32 n = numBytes;
    if ((size_t) n > data.size () - pos) n = (int32) (data.size () - pos);
    if (n > 0) { std::memcpy (buffer, data.data () + pos, (size_t) n); pos += (size_t) n; }
    if (numBytesRead) *numBytesRead = n;
    return kResultOk;
  }
  tresult PLUGIN_API write (void* buffer, int32 numBytes, int32* numBytesWritten) override {
    if (numBytesWritten) *numBytesWritten = 0;
    if (!buffer || numBytes < 0) return kInvalidArgument;
    data.insert (data.end (), (const char*) buffer, (const char*) buffer + numBytes);
    pos += (size_t) numBytes;
    if (numBytesWritten) *numBytesWritten = numBytes;
    return kResultOk;
  }
  tresult PLUGIN_API seek (int64 position, int32 mode, int64* result) override {
    int64 p = position;
    if (mode == kIBSeekSet) p = position;
    else if (mode == kIBSeekCur) p = (int64) pos + position;
    else if (mode == kIBSeekEnd) p = (int64) data.size () + position;
    else return kInvalidArgument;
    if (p < 0) p = 0;
    if (p > (int64) data.size ()) p = (int64) data.size ();
    pos = (size_t) p;
    if (result) *result = p;
    return kResultOk;
  }
  tresult PLUGIN_API tell (int64* position) override {
    if (position) *position = (int64) pos;
    return kResultOk;
  }

private:
  uint32 refs = 1;
};

// Parses an 'MBST' v1 chunk {magic, version, inst, nParams, [pathLen, path, value]*}.
static bool parseChunk (const std::vector<char>& d, int32& inst, int32& nParams,
                        std::map<std::string, float>& params) {
  size_t o = 0; uint32 magic = 0; int32 version = 0;
  if (d.size () < 16) return false;
  std::memcpy (&magic, d.data () + o, 4); o += 4;
  if (magic != 0x4D425354) return false;
  std::memcpy (&version, d.data () + o, 4); o += 4;
  if (version != 1) return false;
  std::memcpy (&inst, d.data () + o, 4); o += 4;
  if (inst != 0 && inst != 1) return false;
  std::memcpy (&nParams, d.data () + o, 4); o += 4;
  if (nParams < 0 || nParams > 1024) return false;
  for (int32 p = 0; p < nParams; ++p) {
    if (o + 4 > d.size ()) return false;
    int32 len = 0; std::memcpy (&len, d.data () + o, 4); o += 4;
    if (len < 0 || len > 4096 || o + (size_t) len + 4 > d.size ()) return false;
    std::string path (d.data () + o, (size_t) len); o += (size_t) len;
    float v = 0.f; std::memcpy (&v, d.data () + o, 4); o += 4;
    params[path] = v;
  }
  return true;
}

int main (int argc, char** argv) {
  const char* dllPath = argc > 1 ? argv[1] : "build-vst3/vst3/MBIRA.vst3/Contents/x86_64-win/MBIRA.vst3";
  HMODULE mod = LoadLibraryA (dllPath);
  if (!mod) { fprintf (stderr, "FAIL: LoadLibraryA(%s) err=%lu\n", dllPath, GetLastError ()); return 1; }
  auto getFactory = (GetPluginFactoryFunc) GetProcAddress (mod, "GetPluginFactory");
  if (!getFactory) { fprintf (stderr, "FAIL: no GetPluginFactory export\n"); return 1; }

  IPluginFactory* factory = getFactory ();
  if (!factory) { fprintf (stderr, "FAIL: GetPluginFactory returned null\n"); return 1; }
  fprintf (stderr, "factory: classes=%d\n", factory->countClasses ());

  IComponent* comp = nullptr;
  IEditController* ctrl = nullptr;
  for (int32 i = 0; i < factory->countClasses (); ++i) {
    PClassInfo ci;
    if (factory->getClassInfo (i, &ci) != kResultOk) continue;
    FUnknown* inst = nullptr;
    if (factory->createInstance (ci.cid, IComponent::iid, (void**) &inst) == kResultOk && inst) {
      comp = (IComponent*) inst;
      fprintf (stderr, "component: name='%s' category='%s'\n", ci.name, ci.category);
    } else if (factory->createInstance (ci.cid, IEditController::iid, (void**) &inst) == kResultOk && inst) {
      ctrl = (IEditController*) inst;
      fprintf (stderr, "controller: name='%s'\n", ci.name);
    }
  }
  if (!comp || !ctrl) { fprintf (stderr, "FAIL: could not create component/controller\n"); return 1; }

  if (comp->initialize (nullptr) != kResultOk) { fprintf (stderr, "FAIL: component initialize\n"); return 1; }
  if (ctrl->initialize (nullptr) != kResultOk) { fprintf (stderr, "FAIL: controller initialize\n"); return 1; }
  ctrl->setComponentState (nullptr); // flush (no state)

  TUID ctrlCid {};
  if (comp->getControllerClassId (ctrlCid) != kResultTrue) { fprintf (stderr, "FAIL: controllerClassId\n"); return 1; }

  IAudioProcessor* proc = nullptr;
  comp->queryInterface (IAudioProcessor::iid, (void**) &proc);
  if (!proc) { fprintf (stderr, "FAIL: no IAudioProcessor\n"); return 1; }

  ProcessSetup setup { kRealtime, kSample32, 256, 48000.0 };
  if (proc->setupProcessing (setup) != kResultOk) { fprintf (stderr, "FAIL: setupProcessing\n"); return 1; }
  if (comp->setActive (true) != kResultOk) { fprintf (stderr, "FAIL: setActive(true)\n"); return 1; }
  if (proc->setProcessing (true) != kResultOk && proc->setProcessing (true) != kNotImplemented)
    { fprintf (stderr, "FAIL: setProcessing(true)\n"); return 1; }

  // process loop: note-on at block 0 (dzaVadzimu), switch instrument at
  // switchBlock, new note-on at reNoteBlock (nyunga-nyunga). Peak per phase is
  // measured and both must be non-silent.
  const int32 block = 256, blocks = 48000 / block;
  const int32 switchBlock = 100, reNoteBlock = 101;
  std::vector<float> planes (2 * block, 0.f);
  double peakDza = 0.0, peakNyunga = 0.0;
  for (int32 b = 0; b < blocks; ++b) {
    ProcessData data {};
    ProcessContext ctx {};
    ctx.sampleRate = 48000.0;
    data.processContext = &ctx;
    data.numSamples = block;
    data.numInputs = 0; data.numOutputs = 1;
    AudioBusBuffers out {};
    out.numChannels = 2;
    float* chans[2] { planes.data (), planes.data () + block };
    out.channelBuffers32 = chans;
    data.outputs = &out;

    ParameterChanges pc (1);
    if (b == switchBlock) {
      int32 idx = 0;
      IParamValueQueue* q = pc.addParameterData (kInstParam, idx);
      if (q) q->addPoint (0, 1.0, idx);
      data.inputParameterChanges = &pc;
    }

    if (b == 5) {  // early dza note: stresses the startup-load/race fix
      EventList events;
      Event ev {};
      ev.busIndex = 0; ev.sampleOffset = 0; ev.ppqPosition = 0; ev.flags = 0;
      ev.type = Event::kNoteOnEvent;
      ev.noteOn.channel = 0; ev.noteOn.pitch = 64; ev.noteOn.velocity = 100.f / 127.f;
      events.addEvent (ev);
      data.inputEvents = &events;
    }
    if (b == reNoteBlock) {
      EventList events;
      Event ev {};
      ev.busIndex = 0; ev.sampleOffset = 0; ev.ppqPosition = 0; ev.flags = 0;
      ev.type = Event::kNoteOnEvent;
      ev.noteOn.channel = 0; ev.noteOn.pitch = 72; ev.noteOn.velocity = 100.f / 127.f;
      events.addEvent (ev);
      data.inputEvents = &events;
    }

    if (proc->process (data) != kResultOk) { fprintf (stderr, "FAIL: process\n"); return 1; }
    if (b > 10 && b < switchBlock)
      for (int32 i = 0; i < block; ++i) peakDza = std::max (peakDza, (double) std::fabs (chans[0][i]));
    if (b > reNoteBlock + 3)
      for (int32 i = 0; i < block; ++i) peakNyunga = std::max (peakNyunga, (double) std::fabs (chans[0][i]));
  }

  // ---------------------------------------------------------------------------
  // Automation phases: host-facing DSP params must change the rendered output.
  // master is a post-limiter fader (gain = p^2.5), so the same note at master
  // 0.5 peaks at ~0.1768x the master 1.0 peak, and master 0.0 is silence.
  // voices.max=8 is written into the state chunk and read back via getState.
  auto pushParam = [] (ParameterChanges& pc, ParamID id, ParamValue v) {
    int32 idx = 0;
    IParamValueQueue* q = pc.addParameterData (id, idx);
    if (q) q->addPoint (0, v, idx);
  };
  auto pushNote = [] (EventList& events, int32 pitch, bool on) {
    Event ev {};
    ev.busIndex = 0; ev.sampleOffset = 0; ev.ppqPosition = 0; ev.flags = 0;
    ev.type = on ? Event::kNoteOnEvent : Event::kNoteOffEvent;
    if (on) { ev.noteOn.channel = 0; ev.noteOn.pitch = pitch; ev.noteOn.velocity = 100.f / 127.f; }
    else { ev.noteOff.channel = 0; ev.noteOff.pitch = pitch; ev.noteOff.velocity = 0.f; }
    events.addEvent (ev);
  };
  double peakMid = 0.0, peakMute = 0.0, peakFull = 0.0;
  const int32 paramBlocks = 100;
  for (int32 b = 0; b < paramBlocks; ++b) {
    ProcessData data {};
    ProcessContext ctx {};
    ctx.sampleRate = 48000.0;
    data.processContext = &ctx;
    data.numSamples = block;
    data.numInputs = 0; data.numOutputs = 1;
    AudioBusBuffers out {};
    out.numChannels = 2;
    float* chans[2] { planes.data (), planes.data () + block };
    out.channelBuffers32 = chans;
    data.outputs = &out;

    ParameterChanges pc (3);
    if (b == 0) pushParam (pc, kInstParam, 0.0);   // back to dza (drops the ringing nyunga voice)
    if (b == 2) pushParam (pc, kMasterParam, 0.5);
    if (b == 28) pushParam (pc, kMasterParam, 0.0);
    if (b == 50) pushParam (pc, kMasterParam, 1.0);
    if (b == 75) pushParam (pc, kVoicesMaxParam, 0.0);  // normalized 0 -> 8 voices
    if (b == 0 || b == 2 || b == 28 || b == 48 || b == 50 || b == 75) data.inputParameterChanges = &pc;

    EventList events;
    if (b == 5) pushNote (events, 60, true);    // rings under master 0.5
    if (b == 24) pushNote (events, 60, false);
    if (b == 54) pushNote (events, 60, true);   // same pitch again under master 1.0
    if (b == 72) pushNote (events, 60, false);
    if (b == 5 || b == 24 || b == 54 || b == 72) data.inputEvents = &events;

    if (proc->process (data) != kResultOk) { fprintf (stderr, "FAIL: process\n"); return 1; }
    if (getenv ("MBIRA_TRACE")) {
      double pk = 0.0;
      for (int32 i = 0; i < block; ++i) pk = std::max (pk, (double) std::fabs (chans[0][i]));
      fprintf (stderr, "blk %d peak %.5f\n", b, pk);
    }
    if (b > 9 && b < 23)   // settled ring of note 60 under master 0.5
      for (int32 i = 0; i < block; ++i) peakMid = std::max (peakMid, (double) std::fabs (chans[0][i]));
    if (b > 39 && b < 49)  // master 0.0, nothing struck: the whole mix must be silent
      for (int32 i = 0; i < block; ++i) peakMute = std::max (peakMute, (double) std::fabs (chans[0][i]));
    if (b > 57 && b < 71)  // settled ring of note 60 under master 1.0
      for (int32 i = 0; i < block; ++i) peakFull = std::max (peakFull, (double) std::fabs (chans[0][i]));
  }

  // State chunk: written params must round-trip through getState.
  ChunkStream stateStream;
  bool stateOk = comp->getState ((IBStream*) &stateStream) == kResultOk;
  int32 chunkInst = -1, chunkNParams = -1;
  std::map<std::string, float> chunkParams;
  bool chunkOk = stateOk && parseChunk (stateStream.data, chunkInst, chunkNParams, chunkParams);
  bool voicesOk = chunkOk && chunkParams.count ("voices.max") &&
                  std::fabs (chunkParams["voices.max"] - 8.0f) < 1e-4;
  bool masterOk = chunkOk && chunkParams.count ("master") &&
                  std::fabs (chunkParams["master"] - 1.0f) < 1e-4;
  fprintf (stderr, "chunk: ok=%d inst=%d nParams=%d voices.max=%.1f master=%.3f\n",
           (int) chunkOk, chunkInst, chunkNParams,
           chunkParams.count ("voices.max") ? chunkParams["voices.max"] : -1.f,
           chunkParams.count ("master") ? chunkParams["master"] : -1.f);

  // Hygiene: restore voices.max to 64 so the plugin does not park at 8 voices.
  {
    ProcessData data {};
    ProcessContext ctx {};
    ctx.sampleRate = 48000.0;
    data.processContext = &ctx;
    data.numSamples = block;
    data.numInputs = 0; data.numOutputs = 1;
    AudioBusBuffers out {};
    out.numChannels = 2;
    float* chans[2] { planes.data (), planes.data () + block };
    out.channelBuffers32 = chans;
    data.outputs = &out;
    ParameterChanges pc (1);
    pushParam (pc, kVoicesMaxParam, 1.0);
    data.inputParameterChanges = &pc;
    if (proc->process (data) != kResultOk) { fprintf (stderr, "FAIL: process\n"); return 1; }
  }

  proc->setProcessing (false);
  comp->setActive (false);
  proc->release ();
  comp->terminate ();
  ctrl->terminate ();
  comp->release (); ctrl->release ();
  factory->release ();
  FreeLibrary (mod);

  double dbfsD = 20.0 * std::log10 (peakDza > 1e-9 ? peakDza : 1e-9);
  double dbfsN = 20.0 * std::log10 (peakNyunga > 1e-9 ? peakNyunga : 1e-9);
  double ratio = peakFull > 1e-9 ? peakMid / peakFull : 0.0;
  // master 0.5 on the same note must be ~0.5^2.5 = 0.1768 of the master 1.0
  // peak (post-limiter fader, limiter idle at these levels), master 0.0 must
  // be silence, and the automation params must round-trip in the chunk.
  bool ok = (peakDza > 1e-3) && (peakNyunga > 1e-3)
            && (peakMute < 1e-4) && (peakFull > 1e-3)
            && (ratio > 0.10 && ratio < 0.30)
            && voicesOk && masterOk;
  printf ("{\"smoke\":\"vst3\",\"peak_dza\":%.6f,\"peak_dza_dbfs\":%.2f,\"peak_nyunga\":%.6f,\"peak_nyunga_dbfs\":%.2f,"
          "\"peak_master05\":%.6f,\"peak_master0\":%.6f,\"master_ratio\":%.4f,\"chunk_params_ok\":%s,\"ok\":%s}\n",
          peakDza, dbfsD, peakNyunga, dbfsN, peakMid, peakMute, ratio,
          (voicesOk && masterOk) ? "true" : "false", ok ? "true" : "false");
  return ok ? 0 : 1;
}
