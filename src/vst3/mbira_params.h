// MBIRA VST3 — shared parameter definitions.
//
// The ParamID assignment and the normalized<->DSP-value mapping for every
// host-facing parameter. MbiraPlugin.cpp (controller + processor) and
// SmokeHost.cpp (offline test host) MUST address the same ids, so they share
// this header instead of duplicating constants.
//
// v1 parameter set (audit §6 Phase D 12 / spec §2.2):
//   1001 Instrument        (discrete 2: 0 = dzaVadzimu, 1 = nyunga-nyunga)
//   1002 macro.resonance   (0..1 continuous, default 0.5)
//   1003 macro.buzz        (0..1 continuous, default 0.5)
//   1004 macro.brightness  (0..1 continuous, default 0.5)
//   1005 master            (0..1 continuous, default 1.0 = unity, post-limiter)
//   1006 voices.max        (int 8..64, stepCount 56, default 64)
#pragma once

#include <cstring>
#include <pluginterfaces/vst/vsttypes.h>

namespace MbiraVst3 {

using Steinberg::Vst::ParamID;

constexpr ParamID kInstrumentParamId = 1001;
constexpr ParamID kMacroResonanceParamId = 1002;
constexpr ParamID kMacroBuzzParamId = 1003;
constexpr ParamID kMacroBrightnessParamId = 1004;
constexpr ParamID kMasterParamId = 1005;
constexpr ParamID kVoicesMaxParamId = 1006;
constexpr ParamID kUnknownParamId = static_cast<ParamID> (-1);

// JS param path (__mbira.setParam / recall paths) for a DSP param id; nullptr
// for the Instrument param (it routes to loadInstrument, not setParam).
inline const char* jsPathFor (ParamID id) {
  switch (id) {
    case kMacroResonanceParamId:  return "macro.resonance";
    case kMacroBuzzParamId:       return "macro.buzz";
    case kMacroBrightnessParamId: return "macro.brightness";
    case kMasterParamId:          return "master";
    case kVoicesMaxParamId:       return "voices.max";
    default: return nullptr;
  }
}

// Reverse lookup for the state chunk reader; kUnknownParamId for paths this
// build does not know (a newer save on an older build must still load).
inline ParamID paramForJsPath (const char* path) {
  if (!path) return kUnknownParamId;
  if (std::strcmp (path, "macro.resonance") == 0)  return kMacroResonanceParamId;
  if (std::strcmp (path, "macro.buzz") == 0)       return kMacroBuzzParamId;
  if (std::strcmp (path, "macro.brightness") == 0) return kMacroBrightnessParamId;
  if (std::strcmp (path, "master") == 0)           return kMasterParamId;
  if (std::strcmp (path, "voices.max") == 0)       return kVoicesMaxParamId;
  return kUnknownParamId;
}

// normalized (0..1) -> DSP value. voices.max spans the 8..64 integer range the
// DSP clamps to; every other DSP param is 0..1.
inline double dspValueFor (ParamID id, double normalized) {
  if (id == kVoicesMaxParamId) {
    double n = 8.0 + normalized * 56.0;
    if (n < 8.0) n = 8.0;
    if (n > 64.0) n = 64.0;
    return static_cast<double> (static_cast<int> (n + 0.5));
  }
  return normalized;
}

// DSP value -> normalized (controller restore after setComponentState).
inline double normalizedFor (ParamID id, double value) {
  if (id == kVoicesMaxParamId) return (value - 8.0) / 56.0;
  return value;
}

} // namespace MbiraVst3
