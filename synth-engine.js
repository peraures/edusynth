/**
 * EduSynthEngine
 * Web Audio API synthesizer designed for visual & interactive education.
 * Supports Mono (1 voice) and Polyphonic (2..8 voices) operation.
 *
 * Per-Voice Audio Signal Path:
 *   VCO (7-voice Unison pool) -> VCF (dual-stage 6/12/18/24 dB/oct) -> VCA (clipped [0, 1] CV)
 *   -> Shared Analysers (vcoAnalyser, vcfAnalyser, vcaAnalyser) -> MasterGain -> Destination
 *
 * Modulators:
 *   Per-voice EG1, EG2: ConstantSourceNode -> egGain (ADSR) -> egAnalyser & egDepth -> Target AudioParam
 *   Global LFO1: OscillatorNode (BI/UNI) -> lfoAnalyser & lfoDepth -> All Voices' Target AudioParams
 */
class EduSynthEngine {
  constructor() {
    this.ctx = null;
    this.isInitialized = false;

    // Shared buses & analysers
    this.vcoBus = null;
    this.vcoAnalyser = null;
    this.vcfBus = null;
    this.vcfAnalyser = null;
    this.vcaBus = null;
    this.vcaAnalyser = null;
    this.masterGain = null;

    this.maxPoly = 8;
    this.maxUnison = 7;
    this.voices = [];
    this.activeVoiceIndex = 0;

    // Modulator structures (egs points to active voice's EGs for visualizers)
    this.egs = {};
    this.lfos = {};

    // Current parameters
    this.params = {
      voiceCount: 1, // 1 = Mono, 2..8 = Poly
      vco: {
        type: 'sawtooth',
        octave: 0,
        crs: 0,
        finetune: 0,
        unison: 1,
        detune: 20,
        blend: 75,
      },
      vcf: {
        type: 'lowpass',
        frequency: 1800,
        Q: 2.5,
        slope: 12,
        keytrack: false,
        bypass: false,
      },
      vca: {
        level: 0.0,
      },
      reverb: {
        bypass: true,
        decay: 1.8,
        mix: 0.3,
      },
      delay: {
        bypass: true,
        time: 0.28,
        feedback: 0.35,
        mix: 0.25,
      },
      master: {
        volume: 0.65,
        hold: false,
      },
      eg1: {
        attack: 0.03,
        decay: 0.3,
        sustain: 0.65,
        release: 0.45,
        aCurve: 0,
        dCurve: 0,
        rCurve: 0,
        target: 'vca-level',
        amount: 0.8,
      },
      eg2: {
        attack: 0.05,
        decay: 0.4,
        sustain: 0.25,
        release: 0.5,
        aCurve: 0,
        dCurve: 0,
        rCurve: 0,
        target: 'none',
        amount: 0.0,
      },
      lfo1: {
        type: 'sine',
        rate: 1.0,
        unipolar: false,
        target: 'none',
        amount: 0.0,
      },
      lfo2: {
        type: 'sine',
        rate: 1.0,
        unipolar: false,
        target: 'none',
        amount: 0.0,
      },
    };

    // Note tracking
    this.activeNotes = [];
    this.currentFrequency = 261.63; // C4 default
    this.isGateOpen = false;
    this.gateOnPerfTime = 0;
    this.gateOffPerfTime = 0;
    this._wasUnisonModActive = false;
  }

  init() {
    if (this.isInitialized) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();

    // Shared [0, 1] CV WaveShaper curve ([-4, +4] -> [0, 1])
    const curveLen = 2049;
    const clipCurve = new Float32Array(curveLen);
    for (let i = 0; i < curveLen; i++) {
      const x = ((i / (curveLen - 1)) * 2 - 1) * 4.0;
      clipCurve[i] = Math.max(0.0, Math.min(1.0, x));
    }

    // Shared stage summing buses & analysers
    this.vcoBus = this.ctx.createGain();
    this.vcoBus.gain.value = 1.0;
    this.vcoAnalyser = this.ctx.createAnalyser();
    this.vcoAnalyser.fftSize = 4096;
    this.vcoBus.connect(this.vcoAnalyser);

    this.vcfBus = this.ctx.createGain();
    this.vcfBus.gain.value = 1.0;
    this.vcfAnalyser = this.ctx.createAnalyser();
    this.vcfAnalyser.fftSize = 4096;
    this.vcfBus.connect(this.vcfAnalyser);

    this.vcaBus = this.ctx.createGain();
    this.vcaBus.gain.value = 1.0;

    // --- FX Stage 1: Reverb (ConvolverNode + Dry/Wet + Bypass) ---
    this.reverbIn = this.ctx.createGain();
    this.reverbDryGain = this.ctx.createGain();
    this.reverbWetGain = this.ctx.createGain();
    this.reverbConvolver = this.ctx.createConvolver();
    this.reverbConvolver.buffer = this._buildReverbIR(this.params.reverb.decay);
    this.reverbTone = this.ctx.createBiquadFilter();
    this.reverbTone.type = 'lowpass';
    this.reverbTone.frequency.value = 6500;
    this.reverbOut = this.ctx.createGain();

    this.reverbIn.connect(this.reverbDryGain);
    this.reverbDryGain.connect(this.reverbOut);
    this.reverbIn.connect(this.reverbConvolver);
    this.reverbConvolver.connect(this.reverbTone);
    this.reverbTone.connect(this.reverbWetGain);
    this.reverbWetGain.connect(this.reverbOut);

    // --- FX Stage 2: Delay (DelayNode + Feedback + Damping + Dry/Wet + Bypass) ---
    this.delayIn = this.ctx.createGain();
    this.delayDryGain = this.ctx.createGain();
    this.delayWetGain = this.ctx.createGain();
    this.delayNode = this.ctx.createDelay(1.2);
    this.delayNode.delayTime.value = this.params.delay.time;
    this.delayTone = this.ctx.createBiquadFilter();
    this.delayTone.type = 'lowpass';
    this.delayTone.frequency.value = 5500;
    this.delayFeedbackGain = this.ctx.createGain();
    this.delayFeedbackGain.gain.value = 0;
    this.delayOut = this.ctx.createGain();

    this.delayIn.connect(this.delayDryGain);
    this.delayDryGain.connect(this.delayOut);
    this.delayIn.connect(this.delayNode);
    this.delayNode.connect(this.delayTone);
    this.delayTone.connect(this.delayWetGain);
    this.delayWetGain.connect(this.delayOut);
    this.delayTone.connect(this.delayFeedbackGain);
    this.delayFeedbackGain.connect(this.delayNode);

    this.vcaAnalyser = this.ctx.createAnalyser();
    this.vcaAnalyser.fftSize = 4096;
    this.vcaAnalyser.smoothingTimeConstant = 0.72;
    this.vcaAnalyser.minDecibels = -85;
    this.vcaAnalyser.maxDecibels = -10;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.params.master.volume;

    // Clean transparent brickwall safety limiter (no non-linear WaveShaper distortion)
    this.masterLimiter = this.ctx.createDynamicsCompressor();
    this.masterLimiter.threshold.setValueAtTime(-2.0, this.ctx.currentTime);
    this.masterLimiter.knee.setValueAtTime(6.0, this.ctx.currentTime);
    this.masterLimiter.ratio.setValueAtTime(20.0, this.ctx.currentTime);
    this.masterLimiter.attack.setValueAtTime(0.001, this.ctx.currentTime);
    this.masterLimiter.release.setValueAtTime(0.15, this.ctx.currentTime);

    // Dynamic headroom gain sits AFTER vcaAnalyser so VCA OUT scope displays true 1:1 amplitude
    // matching VCO/VCF scopes, while speaker output stays completely clean and clip-free in Poly mode.
    this.polyHeadroomGain = this.ctx.createGain();
    this.polyHeadroomGain.gain.value = 0.62;

    // Signal flow: VCA Bus -> Reverb -> Delay -> VCA Out Analyser -> Poly Headroom -> Master -> Limiter -> Output
    this.vcaBus.connect(this.reverbIn);
    this.reverbOut.connect(this.delayIn);
    this.delayOut.connect(this.vcaAnalyser);
    this.vcaAnalyser.connect(this.polyHeadroomGain);
    this.polyHeadroomGain.connect(this.masterGain);
    this.masterGain.connect(this.masterLimiter);
    this.masterLimiter.connect(this.ctx.destination);

    this._applyReverbGains();
    this._applyDelayParams();

    // Create 8 polyphonic voices
    this.voices = [];
    for (let i = 0; i < this.maxPoly; i++) {
      const voice = this._createPolyVoice(i, clipCurve);
      this.voices.push(voice);
      this._applyVoiceFrequency(voice, this.currentFrequency);
      this._applyVoiceUnisonLayout(voice);
      this._applyVoiceFilterSlope(voice);
    }
    this.activeVoiceIndex = 0;
    this.egs = this.voices[0].egs;
    this._syncMonitorVoiceTap();

    // Global LFOs
    this._createLFO('lfo1');
    this._createLFO('lfo2');

    this.isInitialized = true;
    this._updateAllRoutings();
  }

  _createPolyVoice(index, clipCurve) {
    // 1. VCO (7-voice Unison pool)
    const vcoMix = this.ctx.createGain();
    vcoMix.gain.value = 1.0;

    const vcoMainGain = this.ctx.createGain();
    vcoMainGain.gain.value = 1.0;
    vcoMainGain.connect(vcoMix);

    const vcoSubGain = this.ctx.createGain();
    vcoSubGain.gain.value = 0;
    vcoSubGain.connect(vcoMix);

    const vcoBlendCvSum = this.ctx.createGain();
    vcoBlendCvSum.gain.value = 1.0;
    const vcoBlendBiasSrc = this.ctx.createConstantSource();
    vcoBlendBiasSrc.offset.value = this.params.vco.blend / 100;
    const vcoBlendPreScale = this.ctx.createGain();
    vcoBlendPreScale.gain.value = 0.25;
    const vcoBlendClipper = this.ctx.createWaveShaper();
    vcoBlendClipper.curve = clipCurve;

    vcoBlendBiasSrc.connect(vcoBlendCvSum);
    vcoBlendCvSum.connect(vcoBlendPreScale);
    vcoBlendPreScale.connect(vcoBlendClipper);
    vcoBlendClipper.connect(vcoSubGain.gain);
    vcoBlendBiasSrc.start();

    const vcoPitchModBus = this.ctx.createGain();
    vcoPitchModBus.gain.value = 1.0;
    const vcoDetuneModBus = this.ctx.createGain();
    vcoDetuneModBus.gain.value = 1.0;

    const vcoVoices = [];
    for (let i = 0; i < this.maxUnison; i++) {
      const osc = this.ctx.createOscillator();
      osc.type = this.params.vco.type;
      osc.frequency.value = this.currentFrequency;

      const voiceGain = this.ctx.createGain();
      voiceGain.gain.value = i === 0 ? 1.0 : 0.0;

      const detuneScale = this.ctx.createGain();
      detuneScale.gain.value = 0.0;

      vcoPitchModBus.connect(osc.detune);
      vcoDetuneModBus.connect(detuneScale);
      detuneScale.connect(osc.detune);

      osc.connect(voiceGain);
      voiceGain.connect(i === 0 ? vcoMainGain : vcoSubGain);
      osc.start();

      vcoVoices.push({ osc, voiceGain, detuneScale });
    }

    // 2. VCF (Dual-stage 6/12/18/24 dB/oct)
    const vcf = this.ctx.createBiquadFilter();
    vcf.type = this.params.vcf.type;
    vcf.frequency.value = this.params.vcf.frequency;
    vcf.Q.value = this.params.vcf.Q;

    const vcf2 = this.ctx.createBiquadFilter();
    vcf2.type = this.params.vcf.type;
    vcf2.frequency.value = this.params.vcf.frequency;
    vcf2.Q.value = Math.max(0.7, this.params.vcf.Q * 0.5);

    const vcfStage1Gain = this.ctx.createGain();
    const vcfStage2Gain = this.ctx.createGain();
    const vcfBypassGain = this.ctx.createGain();
    vcfBypassGain.gain.value = 0.0;
    const vcfOutSum = this.ctx.createGain();
    vcfOutSum.gain.value = 1.0;

    vcoMix.connect(vcf);
    vcoMix.connect(vcfBypassGain);
    vcfBypassGain.connect(vcfOutSum);
    vcf.connect(vcfStage1Gain);
    vcfStage1Gain.connect(vcfOutSum);
    vcf.connect(vcf2);
    vcf2.connect(vcfStage2Gain);
    vcfStage2Gain.connect(vcfOutSum);

    // 3. VCA with [0, 1] CV clipper
    const vca = this.ctx.createGain();
    vca.gain.value = 0;

    const vcaCvSum = this.ctx.createGain();
    vcaCvSum.gain.value = 1.0;

    const vcaBiasSrc = this.ctx.createConstantSource();
    vcaBiasSrc.offset.value = index === 0 && this.params.voiceCount === 1 ? this.params.vca.level : 0;

    const vcaCvPreScale = this.ctx.createGain();
    vcaCvPreScale.gain.value = 0.25;
    const vcaCvClipper = this.ctx.createWaveShaper();
    vcaCvClipper.curve = clipCurve;

    vcaBiasSrc.connect(vcaCvSum);
    vcaCvSum.connect(vcaCvPreScale);
    vcaCvPreScale.connect(vcaCvClipper);
    vcaCvClipper.connect(vca.gain);
    vcaBiasSrc.start();

    vcfOutSum.connect(vca);

    // Connect voice taps to shared buses (only activeVoiceIndex taps VCO/VCF monitor scopes)
    const vcoTapGain = this.ctx.createGain();
    vcoTapGain.gain.value = index === 0 ? 1.0 : 0.0;
    vcoMix.connect(vcoTapGain);
    vcoTapGain.connect(this.vcoBus);

    const vcfTapGain = this.ctx.createGain();
    vcfTapGain.gain.value = index === 0 ? 1.0 : 0.0;
    vcfOutSum.connect(vcfTapGain);
    vcfTapGain.connect(this.vcfBus);

    vca.connect(this.vcaBus);

    // 4. Per-voice EGs
    const egs = {
      eg1: this._createEGNode(),
      eg2: this._createEGNode(),
    };

    return {
      index,
      midi: null,
      frequency: this.currentFrequency,
      velocity: 1.0,
      gateOpen: false,
      gateOnPerfTime: 0,
      gateOffPerfTime: 0,
      vcoMix,
      vcoMainGain,
      vcoSubGain,
      vcoBlendCvSum,
      vcoBlendBiasSrc,
      vcoPitchModBus,
      vcoDetuneModBus,
      vcoVoices,
      vcf,
      vcf2,
      vcfStage1Gain,
      vcfStage2Gain,
      vcfBypassGain,
      vca,
      vcaCvSum,
      vcaBiasSrc,
      vcoTapGain,
      vcfTapGain,
      egs,
    };
  }

  _createEGNode() {
    const src = this.ctx.createConstantSource();
    src.offset.value = 1.0;

    const envGain = this.ctx.createGain();
    envGain.gain.value = 0.0;

    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 256;

    const depthGain = this.ctx.createGain();
    depthGain.gain.value = 0.0;

    src.connect(envGain);
    envGain.connect(analyser);
    envGain.connect(depthGain);
    src.start();

    return { src, envGain, analyser, depthGain, currentTarget: null };
  }

  _createLFO(id) {
    const osc = this.ctx.createOscillator();
    osc.type = this.params[id].type;
    osc.frequency.value = this.params[id].rate;

    const oscGain = this.ctx.createGain();
    oscGain.gain.value = this.params[id].unipolar ? 0.5 : 1.0;

    const uniOffset = this.ctx.createConstantSource();
    uniOffset.offset.value = this.params[id].unipolar ? 0.5 : 0.0;

    const sumNode = this.ctx.createGain();
    sumNode.gain.value = 1.0;

    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 256;

    const depthGain = this.ctx.createGain();
    depthGain.gain.value = 0.0;

    osc.connect(oscGain);
    oscGain.connect(sumNode);
    uniOffset.connect(sumNode);
    sumNode.connect(analyser);
    sumNode.connect(depthGain);

    osc.start();
    uniOffset.start();

    this.lfos[id] = { osc, oscGain, uniOffset, sumNode, analyser, depthGain, currentTarget: null };
  }

  _getVoiceTargetParams(voice, target) {
    if (target === 'vco-octave' || target === 'vco-crs' || target === 'vco-finetune') {
      return [voice.vcoPitchModBus];
    }
    if (target === 'vco-detune') return [voice.vcoDetuneModBus];
    if (target === 'vco-blend') return [voice.vcoBlendCvSum];
    if (target === 'vcf-freq' || target === 'vcf') return [voice.vcf.detune, voice.vcf2.detune];
    if (target === 'vcf-q') return [voice.vcf.Q];
    if (target === 'vca-level' || target === 'vca') return [voice.vcaCvSum];
    return [];
  }

  _getModScale(modId, target) {
    const amount = this.params[modId].amount;
    if (target === 'vco-octave') return amount * 2400;
    if (target === 'vco-crs') return amount * 2400;
    if (target === 'vco-finetune') return amount * 100;
    if (target === 'vco-detune') return amount * 50;
    if (target === 'vco-blend') return amount * 1.0;
    if (target === 'vcf-freq' || target === 'vcf') {
      return modId.startsWith('eg') ? amount * 4800 : amount * 2400;
    }
    if (target === 'vcf-q') return amount * 10;
    if (target === 'vca-level' || target === 'vca') {
      return modId.startsWith('eg') ? amount * 1.0 : amount * 0.5;
    }
    return 0;
  }

  _updateModRouting(modId) {
    if (!this.isInitialized) return;
    const isEG = modId.startsWith('eg');
    const target = this.params[modId].target;
    const scale = this._getModScale(modId, target);
    const now = this.ctx.currentTime;

    if (isEG) {
      this.voices.forEach((voice) => {
        const mod = voice.egs[modId];
        try {
          mod.depthGain.disconnect();
        } catch (_) {
          // ignore
        }
        const params = this._getVoiceTargetParams(voice, target);
        if (params.length > 0 && target !== 'none') {
          params.forEach((p) => mod.depthGain.connect(p));
          mod.depthGain.gain.setTargetAtTime(scale, now, 0.015);
          mod.currentTarget = target;
        } else {
          mod.depthGain.gain.setTargetAtTime(0, now, 0.015);
          mod.currentTarget = null;
        }
      });
    } else {
      const mod = this.lfos[modId];
      try {
        mod.depthGain.disconnect();
      } catch (_) {
        // ignore
      }
      if (target !== 'none') {
        let connected = false;
        this.voices.forEach((voice) => {
          const params = this._getVoiceTargetParams(voice, target);
          params.forEach((p) => {
            mod.depthGain.connect(p);
            connected = true;
          });
        });
        mod.depthGain.gain.setTargetAtTime(connected ? scale : 0, now, 0.015);
        mod.currentTarget = connected ? target : null;
      } else {
        mod.depthGain.gain.setTargetAtTime(0, now, 0.015);
        mod.currentTarget = null;
      }
    }
  }

  _syncMonitorVoiceTap() {
    if (!this.isInitialized) return;
    const now = this.ctx.currentTime;
    this.voices.forEach((v, idx) => {
      const active = idx === this.activeVoiceIndex ? 1.0 : 0.0;
      v.vcoTapGain.gain.setTargetAtTime(active, now, 0.004);
      v.vcfTapGain.gain.setTargetAtTime(active, now, 0.004);
    });
  }

  // Linear dynamic headroom based on actually sounding voices (not max poly count):
  // Single notes in Mono & Poly 2..8 have identical loudness (0.62), while simultaneous chords
  // smoothly scale down linearly so output stays completely clean with zero clipping/distortion.
  tickDynamicHeadroom(fastAttack = false) {
    if (!this.isInitialized) return;
    const nowPerf = performance.now();
    const relMs = Math.max(50, this.params.eg1.release * 1000 + 40);
    let effectiveVoices = 0;
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (v.gateOpen) {
        effectiveVoices += 1.0;
      } else if (v.gateOffPerfTime > 0) {
        const dt = nowPerf - v.gateOffPerfTime;
        if (dt >= 0 && dt < relMs) {
          effectiveVoices += 1.0 - dt / relMs;
        }
      }
    }
    const targetGain = 0.62 / Math.pow(Math.max(1.0, effectiveVoices), 0.65);
    const now = this.ctx.currentTime;
    const current = this.polyHeadroomGain.gain.value;
    const tau = targetGain < current ? (fastAttack ? 0.006 : 0.015) : 0.045;
    this.polyHeadroomGain.gain.setTargetAtTime(targetGain, now, tau);
  }

  _updateVCABaseGain() {
    if (!this.isInitialized) return;
    const now = this.ctx.currentTime;
    const lvl = this.params.vca.level;
    const isMono = this.params.voiceCount === 1;
    this.voices.forEach((v, i) => {
      const vel = v.velocity ?? 1.0;
      const val = isMono ? (i === 0 ? lvl * vel : 0) : v.gateOpen ? lvl * vel : 0;
      v.vcaBiasSrc.offset.setTargetAtTime(val, now, 0.015);
    });
  }

  _updateAllRoutings() {
    ['eg1', 'eg2', 'lfo1', 'lfo2'].forEach((id) => this._updateModRouting(id));
    this._updateVCABaseGain();
    this.tickDynamicHeadroom(true);
  }

  // --- Parameter Setters ---

  setVoiceCount(count) {
    const next = Math.max(1, Math.min(this.maxPoly, Math.round(count)));
    this.params.voiceCount = next;
    if (!this.isInitialized) return;
    if (next === 1) {
      for (let i = 1; i < this.voices.length; i++) {
        if (this.voices[i].gateOpen) this._triggerVoiceGateOff(this.voices[i]);
        this.voices[i].midi = null;
      }
      this.activeVoiceIndex = 0;
      this.egs = this.voices[0].egs;
    } else {
      for (let i = next; i < this.voices.length; i++) {
        if (this.voices[i].gateOpen) this._triggerVoiceGateOff(this.voices[i]);
        this.voices[i].midi = null;
      }
      if (this.activeVoiceIndex >= next) {
        this.activeVoiceIndex = 0;
        this.egs = this.voices[0].egs;
      }
    }
    this._syncMonitorVoiceTap();
    this._updateVCABaseGain();
    this.tickDynamicHeadroom(true);
  }

  _getUnisonPositions(count) {
    const n = Math.max(1, Math.min(this.maxUnison, Math.round(count)));
    if (n === 1) return [0];
    const raw = [];
    for (let k = 0; k < n; k++) {
      raw.push((2 * k) / (n - 1) - 1);
    }
    raw.sort((a, b) => Math.abs(a) - Math.abs(b));
    return raw;
  }

  _applyVoiceUnisonLayout(voice, unisonOverride = null) {
    const now = this.ctx.currentTime;
    const n = unisonOverride !== null
      ? Math.max(1, Math.min(this.maxUnison, Math.round(unisonOverride)))
      : Math.max(1, Math.min(this.maxUnison, Math.round(this.params.vco.unison)));
    const positions = this._getUnisonPositions(n);
    const baseCents = this.params.vco.crs * 100 + this.params.vco.finetune;
    const detuneSpreadCents = (this.params.vco.detune / 100) * 50;
    const blendFrac = Math.max(0, Math.min(1, this.params.vco.blend / 100));
    const norm = 1 / Math.sqrt(1 + Math.max(0, n - 1) * blendFrac * blendFrac);

    voice.vcoBlendBiasSrc.offset.setTargetAtTime(blendFrac, now, 0.015);
    voice.vcoMainGain.gain.setTargetAtTime(norm, now, 0.015);

    for (let i = 0; i < this.maxUnison; i++) {
      const u = voice.vcoVoices[i];
      if (i < n) {
        const pos = positions[i];
        u.osc.detune.setTargetAtTime(baseCents + pos * detuneSpreadCents, now, 0.01);
        u.detuneScale.gain.setTargetAtTime(pos, now, 0.01);
        u.voiceGain.gain.setTargetAtTime(i === 0 ? 1.0 : norm, now, 0.015);
      } else {
        u.detuneScale.gain.setTargetAtTime(0, now, 0.01);
        u.voiceGain.gain.setTargetAtTime(0, now, 0.015);
      }
    }
  }

  _applyUnisonLayout(unisonOverride = null) {
    if (!this.isInitialized) return;
    this.voices.forEach((v) => this._applyVoiceUnisonLayout(v, unisonOverride));
  }

  tickUnisonModulation() {
    if (!this.isInitialized) return;
    let deltaVoices = 0;
    let active = false;
    ['eg1', 'eg2', 'lfo1', 'lfo2'].forEach((id) => {
      if (this.params[id].target === 'vco-unison' && Math.abs(this.params[id].amount) > 0) {
        active = true;
        deltaVoices += this.getInstantLevel(id) * this.params[id].amount * 6;
      }
    });
    if (active) {
      this._wasUnisonModActive = true;
      this._applyUnisonLayout(this.params.vco.unison + deltaVoices);
    } else if (this._wasUnisonModActive) {
      this._wasUnisonModActive = false;
      this._applyUnisonLayout();
    }
  }

  setVCO(prop, value) {
    this.params.vco[prop] = value;
    if (!this.isInitialized) return;
    if (prop === 'type') {
      this.voices.forEach((voice) => {
        voice.vcoVoices.forEach((u) => { u.osc.type = value; });
      });
    } else if (prop === 'octave') {
      this.voices.forEach((voice) => this._applyVoiceFrequency(voice, voice.frequency));
    } else if (prop === 'crs' || prop === 'finetune' || prop === 'unison' || prop === 'detune' || prop === 'blend') {
      this._applyUnisonLayout();
    }
  }

  _applyVoiceFilterSlope(voice) {
    const now = this.ctx.currentTime;
    if (this.params.vcf.bypass) {
      voice.vcfStage1Gain.gain.setTargetAtTime(0.0, now, 0.015);
      voice.vcfStage2Gain.gain.setTargetAtTime(0.0, now, 0.015);
      voice.vcfBypassGain.gain.setTargetAtTime(1.0, now, 0.015);
      return;
    }
    voice.vcfBypassGain.gain.setTargetAtTime(0.0, now, 0.015);
    const slope = this.params.vcf.slope || 12;
    const q = this.params.vcf.Q;
    if (slope === 6) {
      voice.vcf.Q.setTargetAtTime(Math.max(0.5, q * 0.55), now, 0.015);
      voice.vcfStage1Gain.gain.setTargetAtTime(1.0, now, 0.015);
      voice.vcfStage2Gain.gain.setTargetAtTime(0.0, now, 0.015);
    } else if (slope === 12) {
      voice.vcf.Q.setTargetAtTime(q, now, 0.015);
      voice.vcfStage1Gain.gain.setTargetAtTime(1.0, now, 0.015);
      voice.vcfStage2Gain.gain.setTargetAtTime(0.0, now, 0.015);
    } else if (slope === 18) {
      voice.vcf.Q.setTargetAtTime(q, now, 0.015);
      voice.vcf2.Q.setTargetAtTime(0.707, now, 0.015);
      voice.vcfStage1Gain.gain.setTargetAtTime(0.35, now, 0.015);
      voice.vcfStage2Gain.gain.setTargetAtTime(0.65, now, 0.015);
    } else {
      voice.vcf.Q.setTargetAtTime(q, now, 0.015);
      voice.vcf2.Q.setTargetAtTime(Math.max(0.707, q * 0.5), now, 0.015);
      voice.vcfStage1Gain.gain.setTargetAtTime(0.0, now, 0.015);
      voice.vcfStage2Gain.gain.setTargetAtTime(1.0, now, 0.015);
    }
  }

  _applyVoiceFilterFreq(voice) {
    if (!this.isInitialized) return;
    const now = this.ctx.currentTime;
    const base = this.params.vcf.frequency;
    let freq = base;
    if (this.params.vcf.keytrack) {
      const noteFreq = (voice.frequency || this.currentFrequency) * Math.pow(2, this.params.vco.octave);
      freq = Math.max(20, Math.min(20000, base * (noteFreq / 261.625565)));
    }
    voice.vcf.frequency.setTargetAtTime(freq, now, 0.012);
    voice.vcf2.frequency.setTargetAtTime(freq, now, 0.012);
  }

  setVCF(prop, value) {
    this.params.vcf[prop] = value;
    if (!this.isInitialized) return;
    if (prop === 'type') {
      this.voices.forEach((v) => {
        v.vcf.type = value;
        v.vcf2.type = value;
      });
    } else if (prop === 'frequency' || prop === 'keytrack') {
      this.voices.forEach((v) => this._applyVoiceFilterFreq(v));
    } else if (prop === 'Q' || prop === 'slope' || prop === 'bypass') {
      this.voices.forEach((v) => this._applyVoiceFilterSlope(v));
    }
  }

  setVCA(prop, value) {
    this.params.vca[prop] = value;
    if (!this.isInitialized) return;
    this._updateVCABaseGain();
    this.tickDynamicHeadroom(true);
  }

  _buildReverbIR(decaySec) {
    const sr = this.ctx.sampleRate;
    const dur = Math.max(0.25, Math.min(5.5, decaySec));
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(2, len, sr);
    const fadeSamples = Math.min(len, Math.floor(sr * 0.012));
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, 2.6);
        const attack = i < fadeSamples ? i / fadeSamples : 1.0;
        data[i] = (Math.random() * 2 - 1) * env * attack;
      }
    }
    return buf;
  }

  _applyReverbGains() {
    if (!this.ctx || !this.reverbDryGain) return;
    const now = this.ctx.currentTime;
    const { bypass, mix } = this.params.reverb;
    const dry = bypass ? 1.0 : 1.0 - mix * 0.5;
    const wet = bypass ? 0.0 : mix;
    this.reverbDryGain.gain.setTargetAtTime(dry, now, 0.015);
    this.reverbWetGain.gain.setTargetAtTime(wet, now, 0.015);
  }

  setReverb(prop, value) {
    this.params.reverb[prop] = value;
    if (!this.isInitialized) return;
    if (prop === 'decay') {
      this.reverbConvolver.buffer = this._buildReverbIR(value);
    } else {
      this._applyReverbGains();
    }
  }

  _applyDelayParams() {
    if (!this.ctx || !this.delayDryGain) return;
    const now = this.ctx.currentTime;
    const { bypass, time, feedback, mix } = this.params.delay;
    const dry = bypass ? 1.0 : 1.0 - mix * 0.5;
    const wet = bypass ? 0.0 : mix;
    const fb = bypass ? 0.0 : Math.min(0.85, Math.max(0, feedback));
    this.delayNode.delayTime.setTargetAtTime(Math.max(0.02, Math.min(1.0, time)), now, 0.02);
    this.delayDryGain.gain.setTargetAtTime(dry, now, 0.015);
    this.delayWetGain.gain.setTargetAtTime(wet, now, 0.015);
    this.delayFeedbackGain.gain.setTargetAtTime(fb, now, 0.015);
  }

  setDelay(prop, value) {
    this.params.delay[prop] = value;
    if (!this.isInitialized) return;
    this._applyDelayParams();
  }

  setMaster(prop, value) {
    this.params.master[prop] = value;
    if (!this.isInitialized) return;
    if (prop === 'volume') {
      this.masterGain.gain.setTargetAtTime(value, this.ctx.currentTime, 0.015);
    } else if (prop === 'hold') {
      if (value) {
        if (this.params.voiceCount === 1) {
          this._triggerVoiceGateOn(this.voices[0]);
        } else if (!this.voices.some((v) => v.gateOpen)) {
          this._triggerVoiceGateOn(this.voices[this.activeVoiceIndex]);
        }
      } else {
        if (this.params.voiceCount === 1) {
          if (this.activeNotes.length === 0) {
            this._triggerVoiceGateOff(this.voices[0]);
          }
        } else {
          this.voices.forEach((v) => {
            if (v.gateOpen && !this.activeNotes.includes(v.midi)) {
              this._triggerVoiceGateOff(v);
              v.midi = null;
            }
          });
        }
      }
    }
  }

  setEG(id, prop, value) {
    this.params[id][prop] = value;
    if (!this.isInitialized) return;
    if (prop === 'target' || prop === 'amount') {
      this._updateModRouting(id);
      this._updateVCABaseGain();
    } else if (prop === 'sustain') {
      const now = this.ctx.currentTime;
      const nowPerf = performance.now();
      this.voices.forEach((v) => {
        if (!v.gateOpen) return;
        const elapsed = (nowPerf - v.gateOnPerfTime) / 1000;
        if (elapsed >= this.params[id].attack + this.params[id].decay) {
          const gain = v.egs[id].envGain.gain;
          gain.cancelScheduledValues(now);
          gain.setValueAtTime(gain.value, now);
          gain.setTargetAtTime(value, now, 0.012);
        }
      });
    }
  }

  setLFO(id, prop, value) {
    this.params[id][prop] = value;
    if (!this.isInitialized) return;
    const lfo = this.lfos[id];
    const now = this.ctx.currentTime;
    if (prop === 'type') {
      lfo.osc.type = value;
    } else if (prop === 'rate') {
      lfo.osc.frequency.setTargetAtTime(value, now, 0.015);
    } else if (prop === 'unipolar') {
      lfo.oscGain.gain.setTargetAtTime(value ? 0.5 : 1.0, now, 0.015);
      lfo.uniOffset.offset.setTargetAtTime(value ? 0.5 : 0.0, now, 0.015);
    } else if (prop === 'target' || prop === 'amount') {
      this._updateModRouting(id);
    }
  }

  // --- Note & Envelope Triggering ---

  midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  _applyVoiceFrequency(voice, baseFreq) {
    voice.frequency = baseFreq;
    if (!this.isInitialized) return;
    const octaveMult = Math.pow(2, this.params.vco.octave);
    const freq = baseFreq * octaveMult;
    const now = this.ctx.currentTime;
    voice.vcoVoices.forEach((u) => {
      u.osc.frequency.setTargetAtTime(freq, now, 0.006);
    });
    this._applyVoiceFilterFreq(voice);
  }

  noteOn(midi, velocity = 1.0) {
    this.init();
    if (!this.activeNotes.includes(midi)) {
      this.activeNotes.push(midi);
    }
    const freq = this.midiToFreq(midi);
    this.currentFrequency = freq;

    if (this.params.voiceCount === 1) {
      const v0 = this.voices[0];
      v0.midi = midi;
      this.activeVoiceIndex = 0;
      this.egs = v0.egs;
      this._syncMonitorVoiceTap();
      this._applyVoiceFrequency(v0, freq);
      this._triggerVoiceGateOn(v0, velocity);
      return;
    }

    // Polyphonic voice allocation within [0 .. voiceCount - 1]
    const pool = this.voices.slice(0, this.params.voiceCount);
    let voice = pool.find((v) => v.midi === midi);
    if (!voice) {
      const idle = pool.filter((v) => !v.gateOpen);
      if (idle.length > 0) {
        idle.sort((a, b) => (a.gateOffPerfTime || 0) - (b.gateOffPerfTime || 0));
        voice = idle[0];
      } else {
        // Steal oldest active voice
        const sorted = [...pool].sort((a, b) => a.gateOnPerfTime - b.gateOnPerfTime);
        voice = sorted[0];
      }
    }

    voice.midi = midi;
    this.activeVoiceIndex = voice.index;
    this.egs = voice.egs;
    this._syncMonitorVoiceTap();
    this._applyVoiceFrequency(voice, freq);
    this._triggerVoiceGateOn(voice, velocity);
  }

  noteOff(midi) {
    this.activeNotes = this.activeNotes.filter((n) => n !== midi);

    if (this.params.voiceCount === 1) {
      const v0 = this.voices[0];
      if (this.activeNotes.length > 0) {
        const lastMidi = this.activeNotes[this.activeNotes.length - 1];
        this.currentFrequency = this.midiToFreq(lastMidi);
        v0.midi = lastMidi;
        this._applyVoiceFrequency(v0, this.currentFrequency);
      } else if (!this.params.master.hold) {
        this._triggerVoiceGateOff(v0);
      }
      return;
    }

    if (!this.params.master.hold) {
      this.voices.forEach((v) => {
        if (v.midi === midi && v.gateOpen) {
          this._triggerVoiceGateOff(v);
          v.midi = null;
        }
      });
    }
  }

  panic() {
    this.activeNotes = [];
    this.params.master.hold = false;
    if (!this.isInitialized) return;
    this.voices.forEach((v) => {
      if (v.gateOpen) {
        this._triggerVoiceGateOff(v);
      }
      v.midi = null;
    });
  }

  _buildSegmentCurve(startVal, endVal, curveVal, steps = 48) {
    const arr = new Float32Array(steps);
    const exp = Math.pow(2, curveVal);
    for (let i = 0; i < steps; i++) {
      const u = i / (steps - 1);
      const shaped = Math.pow(u, exp);
      arr[i] = startVal + (endVal - startVal) * shaped;
    }
    return arr;
  }

  _triggerVoiceGateOn(voice, velocity = 1.0) {
    if (!this.isInitialized) return;
    const perfNow = performance.now();
    voice.velocity = Math.max(0.05, Math.min(1.5, velocity));
    voice.gateOpen = true;
    voice.gateOnPerfTime = perfNow;

    this.isGateOpen = true;
    this.gateOnPerfTime = perfNow;

    const now = this.ctx.currentTime;
    ['eg1', 'eg2'].forEach((id) => {
      const p = this.params[id];
      const gain = voice.egs[id].envGain.gain;
      const startVal = gain.value;
      const peakScale = id === 'eg1' ? voice.velocity : 1.0;
      const susTarget = p.sustain * peakScale;
      const atk = Math.max(0.0015, p.attack);
      const dec = Math.max(0.005, p.decay);

      gain.cancelScheduledValues(now);
      gain.setValueAtTime(startVal, now);

      if (Math.abs(p.aCurve) < 0.05) {
        gain.linearRampToValueAtTime(peakScale, now + atk);
      } else {
        gain.setValueCurveAtTime(this._buildSegmentCurve(startVal, peakScale, p.aCurve), now, atk);
      }

      if (Math.abs(p.dCurve) < 0.05) {
        gain.linearRampToValueAtTime(susTarget, now + atk + dec);
      } else {
        gain.setValueCurveAtTime(
          this._buildSegmentCurve(peakScale, susTarget, p.dCurve),
          now + atk + 0.001,
          dec
        );
      }
    });

    this._updateVCABaseGain();
    this.tickDynamicHeadroom(true);
  }

  _triggerVoiceGateOff(voice) {
    if (!this.isInitialized) return;
    const perfNow = performance.now();
    voice.gateOpen = false;
    voice.gateOffPerfTime = perfNow;

    this.isGateOpen = this.voices.some((v) => v.gateOpen);
    if (!this.isGateOpen) {
      this.gateOffPerfTime = perfNow;
    }

    const now = this.ctx.currentTime;
    ['eg1', 'eg2'].forEach((id) => {
      const p = this.params[id];
      const gain = voice.egs[id].envGain.gain;
      const startVal = gain.value;
      const rel = Math.max(0.01, p.release);

      gain.cancelScheduledValues(now);
      gain.setValueAtTime(startVal, now);
      if (Math.abs(p.rCurve) < 0.05) {
        gain.linearRampToValueAtTime(0.0, now + rel);
      } else {
        gain.setValueCurveAtTime(this._buildSegmentCurve(startVal, 0.0, p.rCurve), now, rel);
      }
    });

    this._updateVCABaseGain();
    this.tickDynamicHeadroom(true);
  }

  // --- Readouts for Visualizers ---

  getAnalyserData(stage, buffer) {
    if (!this.isInitialized) return false;
    let analyser = null;
    if (stage === 'vco') analyser = this.vcoAnalyser;
    else if (stage === 'vcf') analyser = this.vcfAnalyser;
    else if (stage === 'vca') analyser = this.vcaAnalyser;
    else if (stage === 'eg1' || stage === 'eg2') analyser = this.egs[stage].analyser;
    else if (stage === 'lfo1' || stage === 'lfo2') analyser = this.lfos[stage].analyser;

    if (!analyser) return false;
    analyser.getFloatTimeDomainData(buffer);
    return true;
  }

  getInstantLevel(modId) {
    if (!this.isInitialized) return 0;
    const analyser = modId.startsWith('eg')
      ? this.egs[modId].analyser
      : this.lfos[modId].analyser;
    const buf = new Float32Array(32);
    analyser.getFloatTimeDomainData(buf);
    return buf[0];
  }
}

window.EduSynthEngine = EduSynthEngine;
