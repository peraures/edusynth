document.addEventListener('DOMContentLoaded', () => {
  const synth = new EduSynthEngine();
  const $ = (id) => document.getElementById(id);

  // Logarithmic mapping for filter cutoff (20 Hz -> 20000 Hz)
  const normToFreq = (t) => Math.round(20 * Math.pow(20000 / 20, t));
  const freqToNorm = (f) => Math.log(f / 20) / Math.log(20000 / 20);

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const midiToName = (midi) => `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;

  // --- Audio Activation & Per-Monitor X-Axis Time Scales ---
  function ensureAudioStarted() {
    synth.init();
  }

  const normToVcaMs = (t) => Math.round(20 * Math.pow(3000 / 20, t));
  const vcaMsToNorm = (ms) => Math.log(ms / 20) / Math.log(3000 / 20);
  const VCA_DEFAULT_NORM = Number(vcaMsToNorm(1500).toFixed(4));
  const MOD_IDS = ['eg1', 'eg2', 'lfo1', 'lfo2'];
  const LFO_IDS = ['lfo1', 'lfo2'];
  const scopeTimeMs = {
    vco: 25,
    vcf: 25,
    vca: 1500,
    eg1: 1500,
    eg2: 1500,
    lfo1: 1500,
    lfo2: 1500,
  };

  const scopeTooltip = $('scope-scale-tooltip');
  function showScopeTooltip(slider, ms) {
    const rect = slider.getBoundingClientRect();
    scopeTooltip.textContent = `${ms}ms`;
    scopeTooltip.style.left = `${rect.left + rect.width / 2}px`;
    scopeTooltip.style.top = `${rect.top - 6}px`;
    scopeTooltip.classList.remove('hidden');
  }
  function hideScopeTooltip() {
    scopeTooltip.classList.add('hidden');
  }

  const vcoVcfSliders = Array.from(document.querySelectorAll('.scope-scale-slider')).filter((s) =>
    ['vco', 'vcf'].includes(s.dataset.scope)
  );

  document.querySelectorAll('.scope-scale-slider').forEach((slider) => {
    const id = slider.dataset.scope;
    const isVcoVcf = id === 'vco' || id === 'vcf';
    const getMs = () => {
      if (isVcoVcf) return parseInt(slider.value, 10);
      if (id === 'vca') return normToVcaMs(parseFloat(slider.value));
      return parseInt(slider.value, 10);
    };

    const applyScale = (ms) => {
      if (isVcoVcf) {
        scopeTimeMs.vco = ms;
        scopeTimeMs.vcf = ms;
        vcoVcfSliders.forEach((s) => {
          if (s !== slider) s.value = slider.value;
        });
      } else {
        scopeTimeMs[id] = ms;
      }
    };

    slider.addEventListener('pointerdown', () => {
      const ms = getMs();
      applyScale(ms);
      showScopeTooltip(slider, ms);
    });
    slider.addEventListener('input', () => {
      const ms = getMs();
      applyScale(ms);
      showScopeTooltip(slider, ms);
    });
    slider.addEventListener('pointerup', hideScopeTooltip);
    slider.addEventListener('blur', hideScopeTooltip);
  });
  window.addEventListener('pointerup', hideScopeTooltip);

  const EG_SUSTAIN_HOLD_SEC = 0.4;
  const egViewTargetSec = { eg1: 1.3, eg2: 1.5 };
  const egViewMaxSec = { eg1: 1.3, eg2: 1.5 };
  const egPrevHasSustain = { eg1: true, eg2: true };
  const egScaleLerpRate = { eg1: 0.24, eg2: 0.24 };
  function autoFitEgScale(id, snap = false) {
    const p = synth.params[id];
    if (!p) return;
    const hasSustain = p.sustain > 0.002;
    const sustainToggled = hasSustain !== egPrevHasSustain[id];
    egPrevHasSustain[id] = hasSustain;

    // Fit full ADSR when Sustain > 0% so Release never clips; A + D only when Sustain = 0% (min 500ms)
    const total = hasSustain
      ? Math.max(0.5, (p.attack + p.decay + EG_SUSTAIN_HOLD_SEC + p.release) * 1.06)
      : Math.max(0.5, (p.attack + p.decay) * 1.12);
    const fitted = Math.min(8.0, total);
    egViewTargetSec[id] = fitted;
    if (snap) {
      egViewMaxSec[id] = fitted;
      egScaleLerpRate[id] = 0.24;
    } else if (sustainToggled) {
      // Gentle, slower zoom easing when transitioning Sustain 0% <-> >0%
      egScaleLerpRate[id] = 0.055;
    }
  }

  // Double-click any slider to reset to its default value
  const DEFAULT_SLIDER_VALUES = {
    'vco-octave': 0,
    'vco-crs': 0,
    'vco-finetune': 0,
    'vco-unison': 1,
    'vco-detune': 20,
    'vco-blend': 75,
    'vcf-freq': freqToNorm(1800),
    'vcf-q': 2.5,
    'vca-level': 0,
    'eg1-amount': 1,
    'eg2-amount': 1,
    'lfo1-amount': 1,
    'lfo2-amount': 1,
    'eg1-a': 0.03,
    'eg1-d': 0.3,
    'eg1-s': 0.65,
    'eg1-r': 0.45,
    'eg2-a': 0.05,
    'eg2-d': 0.4,
    'eg2-s': 0.25,
    'eg2-r': 0.5,
    'lfo1-rate': 1.0,
    'lfo2-rate': 1.0,
    'reverb-decay': 1.8,
    'reverb-mix': 0.3,
    'delay-time': 0.28,
    'delay-feedback': 0.35,
    'delay-mix': 0.25,
    'master-vol': 0.65,
  };

  document.querySelectorAll('input[type="range"]').forEach((el) => {
    el.addEventListener('dblclick', (e) => {
      e.preventDefault();
      const resetSlider = () => {
        if (el.id && DEFAULT_SLIDER_VALUES[el.id] !== undefined) {
          el.value = DEFAULT_SLIDER_VALUES[el.id];
          el.dispatchEvent(new Event('input', { bubbles: true }));
        } else if (el.classList.contains('scope-scale-slider')) {
          const sc = el.dataset.scope;
          el.value = sc === 'vco' || sc === 'vcf' ? 25 : sc === 'vca' ? VCA_DEFAULT_NORM : 1500;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
      };
      resetSlider();
      setTimeout(resetSlider, 0);
    });
  });

  // Prevent sliders/selects/buttons from trapping keyboard focus away from the virtual piano
  document.querySelectorAll('input[type="range"], select, button').forEach((el) => {
    el.addEventListener('pointerup', () => el.blur());
    el.addEventListener('change', () => el.blur());
  });

  // --- Global Topbar Controls ---
  const presetSelect = $('preset-select');
  const masterVol = $('master-vol');
  const demoBtn = $('demo-btn');
  const voiceModeGroup = $('voice-mode-group');
  const voiceSelect = $('voice-count');

  const syncVoiceModeUI = (mode) => {
    if (voiceModeGroup) {
      voiceModeGroup.querySelectorAll('button').forEach((b) =>
        b.classList.toggle('active', b.dataset.vmode === mode)
      );
    }
    if (voiceSelect) {
      voiceSelect.disabled = mode !== 'poly';
    }
    const count = mode === 'poly' && voiceSelect ? parseInt(voiceSelect.value, 10) : 1;
    synth.setVoiceCount(count);
  };

  if (voiceModeGroup) {
    voiceModeGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-vmode]');
      if (!btn) return;
      ensureAudioStarted();
      syncVoiceModeUI(btn.dataset.vmode);
    });
  }

  if (voiceSelect) {
    voiceSelect.addEventListener('change', () => {
      ensureAudioStarted();
      syncVoiceModeUI('poly');
      voiceSelect.blur();
    });
  }

  // --- Bach BWV 846 Prelude Demo Sequencer ---
  const BWV846_BARS = [
    [60, 64, 67, 72, 76], [60, 62, 69, 72, 77], [59, 62, 67, 71, 77], [60, 64, 67, 72, 76],
    [60, 64, 69, 72, 76], [60, 62, 66, 69, 74], [59, 62, 67, 71, 74], [59, 60, 64, 67, 72],
    [57, 60, 64, 67, 72], [50, 57, 62, 66, 72], [55, 59, 62, 67, 71], [55, 58, 64, 67, 73],
    [53, 57, 62, 65, 69], [53, 56, 62, 65, 71], [52, 55, 60, 64, 67], [52, 53, 57, 60, 65],
    [50, 53, 57, 60, 65], [43, 50, 55, 59, 65], [48, 52, 55, 60, 64],
  ];
  const BWV846_SEQ = [];
  BWV846_BARS.forEach(([b1, b2, m1, m2, t1]) => {
    const halfBar = [b1, b2, m1, m2, t1, m1, m2, t1];
    BWV846_SEQ.push(...halfBar, ...halfBar);
  });

  let demoTimer = null;
  let demoStep = 0;
  let demoReleaseTimers = [];

  function stopDemo() {
    if (demoTimer) {
      clearTimeout(demoTimer);
      demoTimer = null;
    }
    demoReleaseTimers.forEach((t) => clearTimeout(t));
    demoReleaseTimers = [];
    synth.panic();
    if (typeof pianoKeysEl !== 'undefined' && pianoKeysEl) {
      pianoKeysEl.querySelectorAll('button.active').forEach((b) => b.classList.remove('active'));
    }
    if (demoBtn) {
      demoBtn.classList.remove('active');
      demoBtn.textContent = '▶ BWV 846';
    }
  }

  function startDemo() {
    ensureAudioStarted();
    stopDemo();
    demoStep = 0;
    if (demoBtn) {
      demoBtn.classList.add('active');
      demoBtn.textContent = '■ Stop';
    }
    const baseStepMs = 208;
    const posVelocities = [0.94, 0.78, 0.62, 0.68, 0.85, 0.58, 0.64, 0.76];
    const posRubatoMs = [22, 8, -4, -5, 0, -4, -3, 18];

    const scheduleNext = () => {
      const idx = demoStep % BWV846_SEQ.length;
      const midi = BWV846_SEQ[idx];
      const posInHalf = idx % 8;
      const barIndex = Math.floor(idx / 16);
      const isFinalBar = barIndex === BWV846_BARS.length - 1;
      const phraseArch = Math.sin(((idx % 16) / 16) * Math.PI);
      const ritMs = isFinalBar ? ((idx % 16) * 5.5) : 0;
      const stepDurationMs = baseStepMs + posRubatoMs[posInHalf] + Math.round((1 - phraseArch) * 8 + ritMs);

      const vel = posVelocities[posInHalf] * (0.9 + 0.14 * phraseArch);
      const holdSteps = synth.params.voiceCount > 1
        ? (posInHalf === 0 ? 7.2 : posInHalf === 1 ? 6.0 : 2.2)
        : 0.92;

      synth.noteOn(midi, vel);
      updateNoteDisplay(midi);
      const keyEl = pianoKeysEl.querySelector(`[data-midi="${midi}"]`);
      if (keyEl) keyEl.classList.add('active');

      const relMs = Math.max(85, Math.round(baseStepMs * holdSteps - 18));
      const relTimer = setTimeout(() => {
        synth.noteOff(midi);
        if (keyEl) keyEl.classList.remove('active');
      }, relMs);
      demoReleaseTimers.push(relTimer);

      demoStep = (demoStep + 1) % BWV846_SEQ.length;
      demoTimer = setTimeout(scheduleNext, stepDurationMs);
    };
    scheduleNext();
  }

  if (demoBtn) {
    demoBtn.addEventListener('click', () => {
      if (demoTimer) stopDemo();
      else startDemo();
    });
  }

  if (presetSelect) {
    presetSelect.addEventListener('change', () => {
      ensureAudioStarted();
      applyPreset(presetSelect.value);
      presetSelect.blur();
    });
  }

  if (masterVol) {
    masterVol.addEventListener('input', () => {
      ensureAudioStarted();
      synth.setMaster('volume', parseFloat(masterVol.value));
    });
  }

  // --- VCO Controls ---
  const vcoWaveGroup = $('vco-wave-group');
  const vcoOctave = $('vco-octave');
  const vcoOctaveVal = $('vco-octave-val');
  const vcoCrs = $('vco-crs');
  const vcoCrsVal = $('vco-crs-val');
  const vcoFinetune = $('vco-finetune');
  const vcoFinetuneVal = $('vco-finetune-val');
  const vcoUnison = $('vco-unison');
  const vcoUnisonVal = $('vco-unison-val');
  const vcoDetune = $('vco-detune');
  const vcoDetuneVal = $('vco-detune-val');
  const vcoBlend = $('vco-blend');
  const vcoBlendVal = $('vco-blend-val');

  vcoWaveGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-wave]');
    if (!btn) return;
    vcoWaveGroup.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    synth.setVCO('type', btn.dataset.wave);
    updateStageReadouts();
  });

  vcoOctave.addEventListener('input', () => {
    const v = parseInt(vcoOctave.value, 10);
    synth.setVCO('octave', v);
    vcoOctaveVal.textContent = v > 0 ? `+${v}` : `${v}`;
    updateStageReadouts();
  });

  vcoCrs.addEventListener('input', () => {
    const v = parseFloat(vcoCrs.value);
    synth.setVCO('crs', v);
    vcoCrsVal.textContent = v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2);
    updateStageReadouts();
  });

  vcoFinetune.addEventListener('input', () => {
    const v = parseInt(vcoFinetune.value, 10);
    synth.setVCO('finetune', v);
    vcoFinetuneVal.textContent = v > 0 ? `+${v} ¢` : `${v} ¢`;
    updateStageReadouts();
  });

  vcoUnison.addEventListener('input', () => {
    const v = parseInt(vcoUnison.value, 10);
    synth.setVCO('unison', v);
    vcoUnisonVal.textContent = `${v}`;
  });

  vcoDetune.addEventListener('input', () => {
    const v = parseInt(vcoDetune.value, 10);
    synth.setVCO('detune', v);
    vcoDetuneVal.textContent = `${v}%`;
  });

  vcoBlend.addEventListener('input', () => {
    const v = parseInt(vcoBlend.value, 10);
    synth.setVCO('blend', v);
    vcoBlendVal.textContent = `${v}%`;
  });

  // --- VCF Controls ---
  const vcfCard = $('mod-vcf');
  const vcfMonitorWrap = document.querySelector('.monitor-vcf');
  const vcfBypassBtn = $('vcf-bypass');
  const vcfTypeGroup = $('vcf-type-group');
  const vcfSlopeGroup = $('vcf-slope-group');
  const vcfKeytrackBtn = $('vcf-keytrack');
  const vcfFreq = $('vcf-freq');
  const vcfFreqVal = $('vcf-freq-val');
  const vcfQ = $('vcf-q');
  const vcfQVal = $('vcf-q-val');

  if (vcfBypassBtn && vcfCard) {
    vcfBypassBtn.addEventListener('click', () => {
      ensureAudioStarted();
      const nextBypass = !synth.params.vcf.bypass;
      synth.setVCF('bypass', nextBypass);
      vcfCard.classList.toggle('bypassed', nextBypass);
      if (vcfMonitorWrap) vcfMonitorWrap.classList.toggle('bypassed', nextBypass);
      vcfBypassBtn.classList.toggle('active', nextBypass);
      vcfBypassBtn.setAttribute('aria-pressed', String(nextBypass));
      drawModWires();
    });
  }

  vcfTypeGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-ftype]');
    if (!btn) return;
    vcfTypeGroup.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    synth.setVCF('type', btn.dataset.ftype);
    updateStageReadouts();
  });

  if (vcfKeytrackBtn) {
    vcfKeytrackBtn.addEventListener('click', () => {
      ensureAudioStarted();
      const next = !synth.params.vcf.keytrack;
      synth.setVCF('keytrack', next);
      vcfKeytrackBtn.classList.toggle('active', next);
      vcfKeytrackBtn.setAttribute('aria-pressed', String(next));
    });
  }

  if (vcfSlopeGroup) {
    vcfSlopeGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-slope]');
      if (!btn) return;
      vcfSlopeGroup.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      synth.setVCF('slope', parseInt(btn.dataset.slope, 10));
    });
  }

  vcfFreq.addEventListener('input', () => {
    const hz = normToFreq(parseFloat(vcfFreq.value));
    synth.setVCF('frequency', hz);
    vcfFreqVal.textContent = `${hz} Hz`;
    updateStageReadouts();
  });

  vcfQ.addEventListener('input', () => {
    const q = parseFloat(vcfQ.value);
    synth.setVCF('Q', q);
    vcfQVal.textContent = q.toFixed(1);
  });

  // --- VCA Controls ---
  const vcaLevel = $('vca-level');
  const vcaLevelVal = $('vca-level-val');
  vcaLevel.addEventListener('input', () => {
    ensureAudioStarted();
    const v = parseFloat(vcaLevel.value);
    synth.setVCA('level', v);
    vcaLevelVal.textContent = `${Math.round(v * 100)}%`;
    updateStageReadouts();
    updateVcaHint();
  });

  // --- FX Controls: Reverb & Delay ---
  const reverbCard = $('fx-reverb');
  const reverbBypassBtn = $('reverb-bypass');
  const reverbDecay = $('reverb-decay');
  const reverbDecayVal = $('reverb-decay-val');
  const reverbMix = $('reverb-mix');
  const reverbMixVal = $('reverb-mix-val');

  if (reverbBypassBtn && reverbCard) {
    reverbBypassBtn.addEventListener('click', () => {
      ensureAudioStarted();
      const nextBypass = !synth.params.reverb.bypass;
      synth.setReverb('bypass', nextBypass);
      reverbCard.classList.toggle('bypassed', nextBypass);
      reverbBypassBtn.classList.toggle('active', nextBypass);
      reverbBypassBtn.setAttribute('aria-pressed', String(nextBypass));
      drawModWires();
    });
  }
  if (reverbDecay) {
    reverbDecay.addEventListener('input', () => {
      const v = parseFloat(reverbDecay.value);
      synth.setReverb('decay', v);
      reverbDecayVal.textContent = `${v.toFixed(1)}s`;
    });
  }
  if (reverbMix) {
    reverbMix.addEventListener('input', () => {
      const v = parseFloat(reverbMix.value);
      synth.setReverb('mix', v);
      reverbMixVal.textContent = `${Math.round(v * 100)}%`;
    });
  }

  const delayCard = $('fx-delay');
  const delayBypassBtn = $('delay-bypass');
  const delayTime = $('delay-time');
  const delayTimeVal = $('delay-time-val');
  const delayFeedback = $('delay-feedback');
  const delayFeedbackVal = $('delay-feedback-val');
  const delayMix = $('delay-mix');
  const delayMixVal = $('delay-mix-val');

  if (delayBypassBtn && delayCard) {
    delayBypassBtn.addEventListener('click', () => {
      ensureAudioStarted();
      const nextBypass = !synth.params.delay.bypass;
      synth.setDelay('bypass', nextBypass);
      delayCard.classList.toggle('bypassed', nextBypass);
      delayBypassBtn.classList.toggle('active', nextBypass);
      delayBypassBtn.setAttribute('aria-pressed', String(nextBypass));
      drawModWires();
    });
  }
  if (delayTime) {
    delayTime.addEventListener('input', () => {
      const v = parseFloat(delayTime.value);
      synth.setDelay('time', v);
      delayTimeVal.textContent = `${Math.round(v * 1000)}ms`;
    });
  }
  if (delayFeedback) {
    delayFeedback.addEventListener('input', () => {
      const v = parseFloat(delayFeedback.value);
      synth.setDelay('feedback', v);
      delayFeedbackVal.textContent = `${Math.round(v * 100)}%`;
    });
  }
  if (delayMix) {
    delayMix.addEventListener('input', () => {
      const v = parseFloat(delayMix.value);
      synth.setDelay('mix', v);
      delayMixVal.textContent = `${Math.round(v * 100)}%`;
    });
  }

  // --- EG 1 & EG 2 Controls ---
  ['eg1', 'eg2'].forEach((id) => {
    const amountSlider = $(`${id}-amount`);
    const amountVal = $(`${id}-amount-val`);

    amountSlider.addEventListener('input', () => {
      const v = parseFloat(amountSlider.value);
      synth.setEG(id, 'amount', v);
      amountVal.textContent = `${Math.round(v * 100)}%`;
      refreshRoutingUI();
    });

    const adsrMap = [
      { key: 'attack', el: `${id}-a`, val: `${id}-a-val`, fmt: (x) => `${Math.round(x * 1000)}ms` },
      { key: 'decay', el: `${id}-d`, val: `${id}-d-val`, fmt: (x) => `${Math.round(x * 1000)}ms` },
      { key: 'sustain', el: `${id}-s`, val: `${id}-s-val`, fmt: (x) => `${Math.round(x * 100)}%` },
      { key: 'release', el: `${id}-r`, val: `${id}-r-val`, fmt: (x) => `${Math.round(x * 1000)}ms` },
    ];

    adsrMap.forEach(({ key, el, val, fmt }) => {
      const input = $(el);
      const out = $(val);
      input.addEventListener('input', () => {
        const num = parseFloat(input.value);
        synth.setEG(id, key, num);
        out.textContent = fmt(num);
        autoFitEgScale(id);
      });
    });
  });

  // --- LFO 1 & LFO 2 Controls ---
  LFO_IDS.forEach((id) => {
    const amountSlider = $(`${id}-amount`);
    const amountVal = $(`${id}-amount-val`);
    const waveGroup = $(`${id}-wave-group`);
    const rateSlider = $(`${id}-rate`);
    const rateVal = $(`${id}-rate-val`);
    const polarityBtn = $(`${id}-polarity-btn`);

    if (polarityBtn) {
      polarityBtn.addEventListener('click', () => {
        const next = !synth.params[id].unipolar;
        synth.setLFO(id, 'unipolar', next);
        polarityBtn.textContent = next ? 'UNI' : 'BI';
        polarityBtn.classList.toggle('unipolar', next);
        refreshRoutingUI();
      });
    }

    amountSlider.addEventListener('input', () => {
      ensureAudioStarted();
      const v = parseFloat(amountSlider.value);
      synth.setLFO(id, 'amount', v);
      amountVal.textContent = `${Math.round(v * 100)}%`;
      refreshRoutingUI();
    });

    waveGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-wave]');
      if (!btn) return;
      waveGroup.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      synth.setLFO(id, 'type', btn.dataset.wave);
    });

    rateSlider.addEventListener('input', () => {
      const hz = parseFloat(rateSlider.value);
      synth.setLFO(id, 'rate', hz);
      rateVal.textContent = `${hz.toFixed(1)} Hz`;
      const lfoRo = $(`${id}-readout`);
      if (lfoRo) lfoRo.textContent = `${hz.toFixed(1)} Hz`;
    });
  });

  MOD_IDS.forEach((id) => {
    const chip = $(`${id}-dest-chip`);
    if (chip) {
      chip.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (synth.params[id].target === 'none') return;
        if (id.startsWith('eg')) synth.setEG(id, 'target', 'none');
        else synth.setLFO(id, 'target', 'none');
        refreshRoutingUI();
      });
    }
  });

  // --- Drag-and-Drop Modulation Assignment ---
  const dragGhost = $('mod-drag-ghost');
  const dropZones = Array.from(document.querySelectorAll('.mod-drop-zone'));
  let activeDragMod = null;
  let dragStartX = 0;
  let dragStartY = 0;

  document.querySelectorAll('[data-mod-drag]').forEach((handle) => {
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      ensureAudioStarted();
      activeDragMod = handle.dataset.modDrag;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      dragGhost.textContent = activeDragMod.startsWith('lfo')
        ? `LFO ${activeDragMod.slice(3)}`
        : activeDragMod.toUpperCase();
      dragGhost.style.left = `${e.clientX}px`;
      dragGhost.style.top = `${e.clientY}px`;
      dragGhost.classList.remove('hidden');
      dropZones.forEach((z) => z.classList.add('drop-ready'));
    });
  });

  window.addEventListener('pointermove', (e) => {
    if (!activeDragMod) return;
    dragGhost.style.left = `${e.clientX}px`;
    dragGhost.style.top = `${e.clientY}px`;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const hoveredZone = el ? el.closest('.mod-drop-zone') : null;
    dropZones.forEach((z) => z.classList.toggle('drop-hover', z === hoveredZone));
  });

  window.addEventListener('pointerup', (e) => {
    if (!activeDragMod) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const zone = el ? el.closest('.mod-drop-zone') : null;
    const movedDist = Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY);
    if (zone) {
      const target = zone.dataset.modTarget;
      const isEG = activeDragMod.startsWith('eg');
      if (isEG) {
        synth.setEG(activeDragMod, 'target', target);
        if (synth.params[activeDragMod].amount === 0) {
          const defAmt = activeDragMod === 'eg1' ? 0.8 : 0.6;
          synth.setEG(activeDragMod, 'amount', defAmt);
          $(`${activeDragMod}-amount`).value = defAmt;
          $(`${activeDragMod}-amount-val`).textContent = `${Math.round(defAmt * 100)}%`;
        }
      } else {
        synth.setLFO(activeDragMod, 'target', target);
        if (synth.params[activeDragMod].amount === 0) {
          const defAmt = 0.35;
          synth.setLFO(activeDragMod, 'amount', defAmt);
          $(`${activeDragMod}-amount`).value = defAmt;
          $(`${activeDragMod}-amount-val`).textContent = `${Math.round(defAmt * 100)}%`;
        }
      }
      refreshRoutingUI();
    } else if (movedDist >= 8 && synth.params[activeDragMod].target !== 'none') {
      // Dropped on empty space -> disconnect existing modulation routing
      if (activeDragMod.startsWith('eg')) synth.setEG(activeDragMod, 'target', 'none');
      else synth.setLFO(activeDragMod, 'target', 'none');
      refreshRoutingUI();
    }
    activeDragMod = null;
    dragGhost.classList.add('hidden');
    dropZones.forEach((z) => z.classList.remove('drop-ready', 'drop-hover'));
  });

  // Right-click a modulated parameter block to clear its modulation
  dropZones.forEach((zone) => {
    zone.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const target = zone.dataset.modTarget;
      ['eg1', 'eg2'].forEach((id) => {
        if (synth.params[id].target === target) synth.setEG(id, 'target', 'none');
      });
      LFO_IDS.forEach((id) => {
        if (synth.params[id].target === target) synth.setLFO(id, 'target', 'none');
      });
      refreshRoutingUI();
    });
  });

  // --- Readouts ---
  function updateStageReadouts() {
    const vcaRo = $('vca-readout');
    if (vcaRo) vcaRo.textContent = `${Math.round(synth.params.vca.level * 100)}%`;
  }

  function updateVcaHint() {
    const canProduceVcaAudio =
      synth.params.vca.level > 0.005 ||
      MOD_IDS.some((id) => {
        const tgt = synth.params[id].target;
        if (tgt !== 'vca-level' && tgt !== 'vca') return false;
        const amt = synth.params[id].amount;
        if (id.startsWith('lfo') && synth.params[id].unipolar) return amt > 0.005;
        return id.startsWith('eg') ? amt > 0.005 : Math.abs(amt) > 0.005;
      });
    $('vca-no-mod-hint').classList.toggle('hidden', canProduceVcaAudio);
  }

  const TARGET_LABELS = {
    'vco-octave': 'OSC · Octave',
    'vco-crs': 'OSC · CRS',
    'vco-finetune': 'OSC · Finetune',
    'vco-unison': 'OSC · Unison',
    'vco-detune': 'OSC · Detune',
    'vco-blend': 'OSC · Blend',
    'vcf-freq': 'VCF · Cutoff',
    'vcf-q': 'VCF · Res',
    'vca-level': 'AMP · Level',
    vco: 'OSC · Detune',
    vcf: 'VCF · Cutoff',
    vca: 'AMP · Level',
  };

  function updateModDestChips() {
    MOD_IDS.forEach((id) => {
      const chip = $(`${id}-dest-chip`);
      if (!chip) return;
      const target = synth.params[id].target;
      const label = TARGET_LABELS[target];
      if (target !== 'none' && label) {
        chip.textContent = `→ ${label} ×`;
        chip.classList.add('assigned');
      } else {
        chip.textContent = '미연결';
        chip.classList.remove('assigned');
      }
    });
  }
  const patchStage = $('patch-stage');
  const modWiresSvg = $('mod-wires-svg');
  const wireElements = {};
  let audioWireElements = [];
  const audioStageAmps = { vco: 0, vcf: 0, vca: 0 };
  const audioColorHist = { vco: [], vcf: [], vca: [] };
  const gateTerminals = {};

  // Hydrate all audio & modulator I/O terminals with flush double-swing gate leaves (+ 'M' badge on modulators)
  document.querySelectorAll('.audio-terminal, .mod-terminal').forEach((el) => {
    const portId = el.dataset.port;
    const isMod = el.classList.contains('mod-terminal');
    el.innerHTML =
      '<span class="gate-frame"></span>' +
      '<span class="gate-leaf gate-left"></span>' +
      '<span class="gate-leaf gate-right"></span>' +
      (isMod
        ? '<span class="mod-gate-m" aria-hidden="true"><svg class="mod-m-icon" viewBox="0 0 20 14" width="12" height="10" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M2 10.5V1.5L10 8.5L18 1.5V10.5"/></svg></span>'
        : '');
    if (portId) gateTerminals[portId] = el;
  });

  function updateGateDoor(portId, amp) {
    const el = gateTerminals[portId];
    if (!el) return;
    const u = Math.max(0, Math.min(1, amp));
    // Logarithmic response curve (ln(1 + 14u) / ln(15)) up to 96 deg for vivid, wide door opening
    const logNorm = u < 0.01 ? 0 : Math.log(1 + 14 * u) / Math.log(15);
    const deg = logNorm * 96;
    el.style.setProperty('--gate-angle', `${deg.toFixed(1)}deg`);
  }

  function audioToWaveColor(amp) {
    const u = Math.min(1, Math.max(0, amp));
    if (u < 0.025) return 'rgb(66, 73, 86)';
    // Crisp visibility boost so active signal is clearly distinct from idle gray
    const boosted = Math.pow(u, 0.72);
    const gray = [66, 73, 86];
    const cyan = [76, 201, 240];
    const bright = [176, 240, 255];
    const lerp = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
    const c = boosted < 0.68 ? lerp(gray, cyan, boosted / 0.68) : lerp(cyan, bright, (boosted - 0.68) / 0.32);
    return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  }

  const UNIFIED_MOD_PALETTE = {
    low: '#0077ff',
    high: '#ff4d00',
    fillLow: 'rgba(0, 119, 255, 0.14)',
    fillHigh: 'rgba(255, 77, 0, 0.38)',
    wire: '#ff6b2b',
    glow: 'rgba(255, 107, 43, 0.95)',
  };
  const MOD_PALETTES = {
    eg1: { ...UNIFIED_MOD_PALETTE, marker: 'url(#arrow-eg1)' },
    eg2: { ...UNIFIED_MOD_PALETTE, marker: 'url(#arrow-eg2)' },
    lfo1: { ...UNIFIED_MOD_PALETTE, fillLow: 'rgba(0, 119, 255, 0.3)', marker: 'url(#arrow-lfo)' },
    lfo2: { ...UNIFIED_MOD_PALETTE, fillLow: 'rgba(0, 119, 255, 0.3)', marker: 'url(#arrow-lfo)' },
  };

  function gradRgb(t, alpha = 1) {
    const u = Math.max(0, Math.min(1, t));
    const lerp = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
    const c = u < 0.5
      ? lerp([0, 119, 255], [190, 120, 255], u * 2)
      : lerp([190, 120, 255], [255, 77, 0], (u - 0.5) * 2);
    return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${alpha})`;
  }

  function updateModAmountBar(id) {
    const rangeEl = $(`${id}-amount-range`);
    if (!rangeEl) return;
    const amt = synth.params[id].amount;
    const norm = (amt + 1) / 2;
    const lo = Math.min(0.5, norm);
    const hi = Math.max(0.5, norm);
    const span = hi - lo;
    if (span < 0.002) {
      rangeEl.classList.remove('active');
      return;
    }
    const pal = MOD_PALETTES[id];
    rangeEl.style.left = `calc(2.5px + (100% - 5px) * ${lo})`;
    rangeEl.style.width = `calc((100% - 5px) * ${span})`;
    rangeEl.style.background = amt >= 0
      ? `linear-gradient(to right, ${pal.low}, ${pal.high})`
      : `linear-gradient(to left, ${pal.low}, ${pal.high})`;
    rangeEl.classList.add('active');
  }

  function refreshRoutingUI() {
    updateVcaHint();
    updateModDestChips();
    MOD_IDS.forEach((id) => {
      const routed = synth.params[id].target !== 'none';
      const term = gateTerminals[`${id}-out`];
      if (term) {
        term.classList.toggle('is-routed', routed);
        if (!routed) updateGateDoor(`${id}-out`, 0);
      }
      const card = $(`mod-${id}`);
      if (card) card.classList.toggle('unrouted', !routed);
    });
    drawModWires();
    MOD_IDS.forEach(updateModAmountBar);
  }

  function drawAudioWires(stageRect) {
    audioWireElements = [];
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const svgDefs = modWiresSvg.querySelector('defs');
    let audioWireIdx = 0;

    const addWire = (d, stageKey, xStart, yStart, xEnd, yEnd) => {
      const idx = audioWireIdx++;
      const gradId = `audio-wave-grad-${idx}`;
      const markerId = `audio-wave-arrow-${idx}`;

      const grad = document.createElementNS(SVG_NS, 'linearGradient');
      grad.setAttribute('id', gradId);
      grad.setAttribute('gradientUnits', 'userSpaceOnUse');
      grad.setAttribute('x1', xStart);
      grad.setAttribute('y1', yStart);
      grad.setAttribute('x2', xEnd);
      grad.setAttribute('y2', yEnd);
      grad.classList.add('dyn-wire-def');

      const stops = [];
      const stopCount = 6;
      for (let i = 0; i < stopCount; i++) {
        const st = document.createElementNS(SVG_NS, 'stop');
        st.setAttribute('offset', `${Math.round((i / (stopCount - 1)) * 100)}%`);
        st.setAttribute('stop-color', '#4a505c');
        grad.appendChild(st);
        stops.push(st);
      }
      svgDefs.appendChild(grad);

      const marker = document.createElementNS(SVG_NS, 'marker');
      marker.setAttribute('id', markerId);
      marker.setAttribute('viewBox', '0 0 10 10');
      marker.setAttribute('refX', '8');
      marker.setAttribute('refY', '5');
      marker.setAttribute('markerWidth', '6');
      marker.setAttribute('markerHeight', '6');
      marker.setAttribute('orient', 'auto-start-reverse');
      marker.classList.add('dyn-wire-def');
      const markerPath = document.createElementNS(SVG_NS, 'path');
      markerPath.setAttribute('d', 'M 0 1 L 10 5 L 0 9 z');
      markerPath.setAttribute('fill', '#4a505c');
      marker.appendChild(markerPath);
      svgDefs.appendChild(marker);

      const g = document.createElementNS(SVG_NS, 'g');
      g.classList.add('wire-group', 'audio-wire-group');

      const bgPath = document.createElementNS(SVG_NS, 'path');
      bgPath.setAttribute('d', d);
      bgPath.setAttribute('stroke', `url(#${gradId})`);
      bgPath.classList.add('mod-wire-bg');

      const flowPath = document.createElementNS(SVG_NS, 'path');
      flowPath.setAttribute('d', d);
      flowPath.setAttribute('stroke', `url(#${gradId})`);
      flowPath.setAttribute('marker-end', `url(#${markerId})`);
      flowPath.classList.add('mod-wire-flow');

      g.appendChild(bgPath);
      g.appendChild(flowPath);
      modWiresSvg.appendChild(g);

      audioWireElements.push({ stage: stageKey, bgPath, flowPath, stops, markerPath });
    };

    const connectPortToMonitor = (portAttr, monAttr, stageKey) => {
      const pEl = document.querySelector(`[data-port="${portAttr}"]`);
      const mEl = document.querySelector(`[data-monitor="${monAttr}"]`);
      if (!pEl || !mEl) return;
      const pr = pEl.getBoundingClientRect();
      const mr = mEl.getBoundingClientRect();

      if (pEl.classList.contains('side-right')) {
        const x1 = pr.right - stageRect.left + 2;
        const y1 = pr.top + pr.height / 2 - stageRect.top;
        const x2 = mr.left - stageRect.left - 4;
        const y2 = mr.top + mr.height / 2 - stageRect.top;
        if (Math.abs(y2 - y1) < 3) {
          addWire(`M ${x1} ${y1} L ${x2} ${y2}`, stageKey, x1, y1, x2, y2);
        } else {
          const midX = (x1 + x2) / 2;
          const r = Math.min(8, Math.abs(x2 - x1) / 3, Math.abs(y2 - y1) / 2);
          const dirY = y2 > y1 ? 1 : -1;
          addWire(`M ${x1} ${y1} L ${midX - r} ${y1} Q ${midX} ${y1} ${midX} ${y1 + dirY * r} L ${midX} ${y2 - dirY * r} Q ${midX} ${y2} ${midX + r} ${y2} L ${x2} ${y2}`, stageKey, x1, y1, x2, y2);
        }
        return;
      }

      const x1 = pr.left + pr.width / 2 - stageRect.left;
      const y1 = pr.top - stageRect.top - 2;
      const x2 = mr.left - stageRect.left - 4;
      const y2 = mr.top + mr.height / 2 - stageRect.top;

      if (x1 <= x2 - 12) {
        const r = Math.min(10, Math.abs(x2 - x1) / 2, Math.abs(y1 - y2) / 2);
        addWire(`M ${x1} ${y1} L ${x1} ${y2 + r} Q ${x1} ${y2} ${x1 + r} ${y2} L ${x2} ${y2}`, stageKey, x1, y1, x2, y2);
      } else {
        const gapY = y1 - 14;
        const outX = mr.left - stageRect.left - 18;
        const r = 6;
        const d = [
          `M ${x1} ${y1}`,
          `L ${x1} ${gapY + r}`,
          `Q ${x1} ${gapY} ${x1 - r} ${gapY}`,
          `L ${outX + r} ${gapY}`,
          `Q ${outX} ${gapY} ${outX} ${gapY - r}`,
          `L ${outX} ${y2 + r}`,
          `Q ${outX} ${y2} ${outX + r} ${y2}`,
          `L ${x2} ${y2}`,
        ].join(' ');
        addWire(d, stageKey, x1, y1, x2, y2);
      }
    };

    const connectMonitorToPort = (monAttr, portAttr, stageKey) => {
      const mEl = document.querySelector(`[data-monitor="${monAttr}"]`);
      const pEl = document.querySelector(`[data-port="${portAttr}"]`);
      if (!mEl || !pEl) return;
      const mr = mEl.getBoundingClientRect();
      const pr = pEl.getBoundingClientRect();
      const x1 = mr.right - stageRect.left + 2;
      const y1 = mr.top + mr.height / 2 - stageRect.top;
      const x2 = pr.left + pr.width / 2 - stageRect.left;
      const y2 = pr.top - stageRect.top - 4;

      if (x2 >= x1 + 14) {
        const r = Math.min(10, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2);
        addWire(`M ${x1} ${y1} L ${x2 - r} ${y1} Q ${x2} ${y1} ${x2} ${y1 + r} L ${x2} ${y2}`, stageKey, x1, y1, x2, y2);
      } else {
        const outX = mr.right - stageRect.left + 18;
        const gapY = y2 - 14;
        const r = 6;
        const d = [
          `M ${x1} ${y1}`,
          `L ${outX - r} ${y1}`,
          `Q ${outX} ${y1} ${outX} ${y1 + r}`,
          `L ${outX} ${gapY - r}`,
          `Q ${outX} ${gapY} ${outX - r} ${gapY}`,
          `L ${x2 + r} ${gapY}`,
          `Q ${x2} ${gapY} ${x2} ${gapY + r}`,
          `L ${x2} ${y2}`,
        ].join(' ');
        addWire(d, stageKey, x1, y1, x2, y2);
      }
    };

    const connectHorizontalChain = (fromAttr, toAttr, stageKey) => {
      const fromEl = document.querySelector(`[data-monitor="${fromAttr}"]`);
      const toEl = document.querySelector(`[data-monitor="${toAttr}"]`);
      if (!fromEl || !toEl) return;
      const fr = fromEl.getBoundingClientRect();
      const tr = toEl.getBoundingClientRect();
      const x1 = fr.right - stageRect.left + 1;
      const x2 = tr.left - stageRect.left - 4;
      const y = (fr.top + fr.bottom) / 2 - stageRect.top;
      if (x2 > x1 + 2) {
        addWire(`M ${x1} ${y} L ${x2} ${y}`, stageKey, x1, y, x2, y);
      }
    };

    const connectFxToVcaOut = (fromAttr, toAttr, stageKey) => {
      const fromEl = document.querySelector(`[data-monitor="${fromAttr}"]`);
      const toEl = document.querySelector(`[data-monitor="${toAttr}"]`);
      if (!fromEl || !toEl) return;
      const fr = fromEl.getBoundingClientRect();
      const tr = toEl.getBoundingClientRect();
      const x1 = (fr.left + fr.right) / 2 - stageRect.left;
      const y1 = fr.bottom - stageRect.top + 1;
      const y2 = tr.top - stageRect.top - 4;
      const trLeft = tr.left - stageRect.left + 12;
      const trRight = tr.right - stageRect.left - 12;
      if (x1 >= trLeft && x1 <= trRight) {
        addWire(`M ${x1} ${y1} L ${x1} ${y2}`, stageKey, x1, y1, x1, y2);
      } else {
        const x2 = (tr.left + tr.right) / 2 - stageRect.left;
        const midY = (y1 + y2) / 2;
        const r = Math.min(8, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 3);
        const dirX = x2 > x1 ? 1 : -1;
        addWire(`M ${x1} ${y1} L ${x1} ${midY - r} Q ${x1} ${midY} ${x1 + dirX * r} ${midY} L ${x2 - dirX * r} ${midY} Q ${x2} ${midY} ${x2} ${midY + r} L ${x2} ${y2}`, stageKey, x1, y1, x2, y2);
      }
    };

    connectPortToMonitor('vco-audio-out', 'vco', 'vco');
    if (synth.params.vcf.bypass) {
      // Bypassed Filter & VCF OUT: route VCO OUT straight across gray VCF OUT into AMPLIFIER input
      const vcoMon = document.querySelector('[data-monitor="vco"]');
      const vcaInPort = document.querySelector('[data-port="vca-audio-in"]');
      if (vcoMon && vcaInPort) {
        const mr = vcoMon.getBoundingClientRect();
        const pr = vcaInPort.getBoundingClientRect();
        const x1 = mr.right - stageRect.left + 2;
        const y1 = mr.top + mr.height / 2 - stageRect.top;
        const x2 = pr.left + pr.width / 2 - stageRect.left;
        const y2 = pr.top - stageRect.top - 4;
        const r = 10;
        addWire(`M ${x1} ${y1} L ${x2 - r} ${y1} Q ${x2} ${y1} ${x2} ${y1 + r} L ${x2} ${y2}`, 'vco', x1, y1, x2, y2);
      }
    } else {
      connectMonitorToPort('vco', 'vcf-audio-in', 'vco');
      connectPortToMonitor('vcf-audio-out', 'vcf', 'vcf');
      connectMonitorToPort('vcf', 'vca-audio-in', 'vcf');
    }

    // AMP -> Reverb -> Delay -> VCA OUT (arrows pass straight across bypassed FX cards)
    const revBypass = synth.params.reverb.bypass;
    const delBypass = synth.params.delay.bypass;
    const ampPort = document.querySelector('[data-port="vca-audio-out"]');
    const revEl = document.querySelector('[data-monitor="fx-reverb"]');
    const delEl = document.querySelector('[data-monitor="fx-delay"]');
    const vcaMon = document.querySelector('[data-monitor="vca"]');

    if (ampPort && revEl && delEl && vcaMon) {
      const pr = ampPort.getBoundingClientRect();
      const rr = revEl.getBoundingClientRect();
      const dr = delEl.getBoundingClientRect();
      const vr = vcaMon.getBoundingClientRect();

      const ax = pr.left + pr.width / 2 - stageRect.left;
      const ay = pr.top - stageRect.top - 2;
      const midY = (rr.top + rr.bottom) / 2 - stageRect.top;
      const delCx = (dr.left + dr.right) / 2 - stageRect.left;
      const vcaTopY = vr.top - stageRect.top - 4;
      const rCorner = 10;

      if (!revBypass && !delBypass) {
        connectPortToMonitor('vca-audio-out', 'fx-reverb', 'vca');
        connectHorizontalChain('fx-reverb', 'fx-delay', 'vca');
        connectFxToVcaOut('fx-delay', 'vca', 'vca');
      } else if (revBypass && !delBypass) {
        const delLeftX = dr.left - stageRect.left - 4;
        addWire(`M ${ax} ${ay} L ${ax} ${midY + rCorner} Q ${ax} ${midY} ${ax + rCorner} ${midY} L ${delLeftX} ${midY}`, 'vca', ax, ay, delLeftX, midY);
        connectFxToVcaOut('fx-delay', 'vca', 'vca');
      } else if (!revBypass && delBypass) {
        connectPortToMonitor('vca-audio-out', 'fx-reverb', 'vca');
        const revRightX = rr.right - stageRect.left + 1;
        addWire(`M ${revRightX} ${midY} L ${delCx - rCorner} ${midY} Q ${delCx} ${midY} ${delCx} ${midY + rCorner} L ${delCx} ${vcaTopY}`, 'vca', revRightX, midY, delCx, vcaTopY);
      } else {
        addWire(
          `M ${ax} ${ay} L ${ax} ${midY + rCorner} Q ${ax} ${midY} ${ax + rCorner} ${midY} ` +
          `L ${delCx - rCorner} ${midY} Q ${delCx} ${midY} ${delCx} ${midY + rCorner} L ${delCx} ${vcaTopY}`,
          'vca', ax, ay, delCx, vcaTopY
        );
      }
    }
  }

  const wireColorHist = { eg1: [], eg2: [], lfo1: [], lfo2: [] };

  // Symmetric EG color scale (+orange, 0 blue, -orange) matching EG Out monitor; idle/0% = gray
  function egToWaveColor(rawLevel, amount) {
    const u = Math.max(0, Math.min(1, rawLevel));
    if (u < 0.004 || Math.abs(amount) < 0.001) return 'rgb(74, 80, 92)';
    const lerp = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
    const stops = [[0, 119, 255], [190, 120, 255], [255, 77, 0]];
    const c = u < 0.5 ? lerp(stops[0], stops[1], u * 2) : lerp(stops[1], stops[2], (u - 0.5) * 2);
    return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  }

  function ampToWaveColor(signedVal) {
    // Dark gray at 0, blue toward negative, orange toward positive
    const u = Math.min(1, Math.abs(signedVal));
    const gray = [74, 80, 92];
    const end = signedVal < 0 ? [0, 119, 255] : [255, 77, 0];
    const r = Math.round(gray[0] + (end[0] - gray[0]) * u);
    const g = Math.round(gray[1] + (end[1] - gray[1]) * u);
    const b = Math.round(gray[2] + (end[2] - gray[2]) * u);
    return `rgb(${r}, ${g}, ${b})`;
  }

  function drawModWires() {
    modWiresSvg.querySelectorAll('g.wire-group').forEach((g) => g.remove());
    modWiresSvg.querySelectorAll('.dyn-wire-def').forEach((el) => el.remove());
    Object.keys(wireElements).forEach((k) => delete wireElements[k]);

    const stageRect = patchStage.getBoundingClientRect();
    if (stageRect.width === 0) return;

    drawAudioWires(stageRect);

    const activeMods = MOD_IDS.filter(
      (id) => synth.params[id].target !== 'none'
    );
    if (activeMods.length === 0) return;

    const svgDefs = modWiresSvg.querySelector('defs');
    const SVG_NS = 'http://www.w3.org/2000/svg';

    // Group active mods per target to assign non-overlapping arrival X slots
    const targetSlots = {};
    activeMods.forEach((id) => {
      const tgt = synth.params[id].target;
      if (!targetSlots[tgt]) targetSlots[tgt] = [];
      targetSlots[tgt].push(id);
    });

    // Compute clear horizontal channel bounds between audio-row bottom and mod-out-port top
    const audioBottom = Math.max(
      ...['mod-vco', 'mod-vcf', 'mod-vca'].map((id) => {
        const el = $(id);
        return el ? el.getBoundingClientRect().bottom - stageRect.top : 0;
      })
    );
    const modTop = Math.min(
      ...MOD_IDS.map((id) => {
        const el = document.querySelector(`[data-port="${id}-out"]`);
        return el ? el.getBoundingClientRect().top - stageRect.top : stageRect.height;
      })
    );

    const channelTop = audioBottom + 8;
    const channelBottom = Math.max(channelTop + 44, modTop - 8);
    const channelSpan = channelBottom - channelTop;

    // Pass 1: Precompute all wire coordinates & evenly spaced dedicated horizontal lanes
    const wireSpecs = [];
    const laneCount = activeMods.length;
    const cornerMax = 5;
    const hopR = laneCount >= 4 ? 4.5 : 5;

    // Collect modulator output port X positions so arrival risers avoid collinear overlap with output stems
    const modPortXs = activeMods.map((id) => {
      const el = document.querySelector(`[data-port="${id}-out"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { id, x: r.left + r.width / 2 - stageRect.left };
    }).filter(Boolean);

    activeMods.forEach((id, activeIdx) => {
      const target = synth.params[id].target;
      const amt = synth.params[id].amount;

      const outEl = document.querySelector(`[data-port="${id}-out"]`);
      const inEl = document.querySelector(`[data-mod-target="${target}"]`);
      if (!outEl || !inEl) return;

      const r1 = outEl.getBoundingClientRect();
      const r2 = inEl.getBoundingClientRect();

      const slotList = targetSlots[target];
      const slotIdx = slotList.indexOf(id);
      const slotSpacing = Math.min(36, (r2.width - 30) / Math.max(1, slotList.length));
      const x1 = r1.left + r1.width / 2 - stageRect.left;
      const y1 = r1.top - stageRect.top - 2;
      let x2 = r2.left + r2.width / 2 + (slotIdx - (slotList.length - 1) / 2) * slotSpacing - stageRect.left;
      const y2 = r2.bottom - stageRect.top + 3;

      // Pick an arrival X that stays >= 10px away from ALL other output stems and earlier arrival risers simultaneously
      const avoidXs = [
        ...modPortXs.filter((mp) => mp.id !== id).map((mp) => mp.x),
        ...wireSpecs.map((w) => w.x2),
      ];
      const boxMinX = r2.left - stageRect.left + 8;
      const boxMaxX = r2.right - stageRect.left - 8;
      const isClear = (cx) => avoidXs.every((ax) => Math.abs(cx - ax) >= 10);
      if (!isClear(x2)) {
        const offsets = [12, -12, 24, -24, 36, -36];
        let bestX = x2;
        let bestMinDist = -1;
        for (const off of offsets) {
          const cand = Math.max(boxMinX, Math.min(boxMaxX, x2 + off));
          if (isClear(cand)) {
            bestX = cand;
            break;
          }
          const minDist = Math.min(...avoidXs.map((ax) => Math.abs(cand - ax)));
          if (minDist > bestMinDist) {
            bestMinDist = minDist;
            bestX = cand;
          }
        }
        x2 = bestX;
      }

      const laneY = laneCount === 1
        ? channelTop + channelSpan * 0.5
        : channelTop + 6 + (activeIdx / (laneCount - 1)) * Math.max(26, channelSpan - 12);
      const dx = x2 - x1;
      const dir = dx >= 0 ? 1 : -1;
      const corner = Math.abs(dx) < 2
        ? 0
        : Math.min(cornerMax, Math.abs(dx) / 2, Math.abs(y1 - laneY) / 2, Math.abs(laneY - y2) / 2);

      wireSpecs.push({ id, activeIdx, target, amt, x1, y1, x2, y2, laneY, dx, dir, corner });
    });

    // Helper: append vertical segment going UP from yFrom to yTo with 3D semicircular hops over earlier horizontal lanes
    const buildUpVertical = (parts, bridgeHalos, x, yFrom, yTo, prevSpecs) => {
      const minY = Math.min(yFrom, yTo);
      const maxY = Math.max(yFrom, yTo);
      const hits = [];
      prevSpecs.forEach((other) => {
        if (Math.abs(other.dx) < 2) return;
        const hxMin = Math.min(other.x1, other.x2);
        const hxMax = Math.max(other.x1, other.x2);
        if (x > hxMin + 1 && x < hxMax - 1 && other.laneY > minY + 2 && other.laneY < maxY - 2) {
          hits.push(other.laneY);
        }
      });
      hits.sort((a, b) => b - a); // Traveling upward (decreasing Y)
      let curY = yFrom;
      hits.forEach((hy) => {
        const availBot = curY - hy;
        const availTop = hy - yTo;
        const r = Math.min(hopR, availBot - 0.5, availTop - 0.5);
        if (r < 2.2) return;
        parts.push(`L ${x} ${hy + r}`);
        parts.push(`A ${r} ${r} 0 0 1 ${x} ${hy - r}`);
        bridgeHalos.push(`M ${x} ${hy + r} A ${r} ${r} 0 0 1 ${x} ${hy - r}`);
        curY = hy - r;
      });
      parts.push(`L ${x} ${yTo}`);
    };

    // Helper: append horizontal segment at laneY from xFrom to xTo with 3D semicircular hops over earlier vertical risers
    const buildHorizontal = (parts, bridgeHalos, xFrom, xTo, laneY, dir, prevSpecs) => {
      const minX = Math.min(xFrom, xTo);
      const maxX = Math.max(xFrom, xTo);
      const hits = [];
      prevSpecs.forEach((other) => {
        const verts = Math.abs(other.dx) < 2
          ? [{ x: other.x1, yTop: other.y2, yBot: other.y1 }]
          : [
              { x: other.x1, yTop: other.laneY, yBot: other.y1 },
              { x: other.x2, yTop: other.y2, yBot: other.laneY },
            ];
        verts.forEach((v) => {
          if (laneY > v.yTop + 1 && laneY < v.yBot - 1 && v.x > minX + 2 && v.x < maxX - 2) {
            hits.push(v.x);
          }
        });
      });
      hits.sort((a, b) => (dir > 0 ? a - b : b - a));
      const sweep = dir > 0 ? 1 : 0; // Arch upward (-Y) over vertical wires
      let curX = xFrom;
      hits.forEach((hx) => {
        const availPrev = Math.abs(hx - curX);
        const availNext = Math.abs(xTo - hx);
        const r = Math.min(hopR, availPrev - 0.5, availNext - 0.5);
        if (r < 2.2) return;
        const sx = hx - dir * r;
        const ex = hx + dir * r;
        parts.push(`L ${sx} ${laneY}`);
        parts.push(`A ${r} ${r} 0 0 ${sweep} ${ex} ${laneY}`);
        bridgeHalos.push(`M ${sx} ${laneY} A ${r} ${r} 0 0 ${sweep} ${ex} ${laneY}`);
        curX = ex;
      });
      parts.push(`L ${xTo} ${laneY}`);
    };

    // Pass 2: Render each wire with 3D arc-hop bridges over earlier-drawn crossing wires
    wireSpecs.forEach((spec, idx) => {
      const { id, amt, x1, y1, x2, y2, laneY, dx, dir, corner } = spec;
      const prevSpecs = wireSpecs.slice(0, idx);
      const parts = [`M ${x1} ${y1}`];
      const bridgeHalos = [];

      if (Math.abs(dx) < 2) {
        buildUpVertical(parts, bridgeHalos, x1, y1, y2, prevSpecs);
      } else {
        buildUpVertical(parts, bridgeHalos, x1, y1, laneY + corner, prevSpecs);
        parts.push(`Q ${x1} ${laneY} ${x1 + dir * corner} ${laneY}`);
        buildHorizontal(parts, bridgeHalos, x1 + dir * corner, x2 - dir * corner, laneY, dir, prevSpecs);
        parts.push(`Q ${x2} ${laneY} ${x2} ${laneY - corner}`);
        buildUpVertical(parts, bridgeHalos, x2, laneY - corner, y2, prevSpecs);
      }
      const d = parts.join(' ');

      const gradId = `wire-grad-${id}`;
      const markerId = `arrow-mod-${id}`;
      const gradEl = document.createElementNS(SVG_NS, 'linearGradient');
      gradEl.setAttribute('id', gradId);
      gradEl.setAttribute('class', 'dyn-wire-def');
      gradEl.setAttribute('gradientUnits', 'userSpaceOnUse');
      gradEl.setAttribute('x1', x1);
      gradEl.setAttribute('y1', y1);
      gradEl.setAttribute('x2', x2);
      gradEl.setAttribute('y2', y2);

      const stopCount = 8;
      const stops = [];
      for (let s = 0; s < stopCount; s++) {
        const stop = document.createElementNS(SVG_NS, 'stop');
        stop.setAttribute('offset', `${(s / (stopCount - 1)) * 100}%`);
        stop.setAttribute('stop-color', '#4a505c');
        gradEl.appendChild(stop);
        stops.push(stop);
      }
      svgDefs.appendChild(gradEl);

      const markerEl = document.createElementNS(SVG_NS, 'marker');
      markerEl.setAttribute('id', markerId);
      markerEl.setAttribute('class', 'dyn-wire-def');
      markerEl.setAttribute('viewBox', '0 0 10 10');
      markerEl.setAttribute('refX', '7');
      markerEl.setAttribute('refY', '5');
      markerEl.setAttribute('markerWidth', '4.8');
      markerEl.setAttribute('markerHeight', '4.8');
      markerEl.setAttribute('orient', 'auto-start-reverse');
      const markerPath = document.createElementNS(SVG_NS, 'path');
      markerPath.setAttribute('d', 'M 1 1.5 L 8.5 5 L 1 8.5 z');
      markerPath.setAttribute('fill', '#4a505c');
      markerEl.appendChild(markerPath);
      svgDefs.appendChild(markerEl);

      const g = document.createElementNS(SVG_NS, 'g');
      g.classList.add('wire-group');

      // 3D depth cutout halos beneath arched crossover hops
      if (bridgeHalos.length > 0) {
        const haloPath = document.createElementNS(SVG_NS, 'path');
        haloPath.setAttribute('d', bridgeHalos.join(' '));
        haloPath.setAttribute('fill', 'none');
        haloPath.setAttribute('stroke', '#070a11');
        haloPath.setAttribute('stroke-width', '7');
        haloPath.setAttribute('stroke-linecap', 'round');
        g.appendChild(haloPath);
      }

      const bgPath = document.createElementNS(SVG_NS, 'path');
      bgPath.setAttribute('d', d);
      bgPath.setAttribute('stroke', `url(#${gradId})`);
      bgPath.classList.add('mod-wire-bg');

      const flowPath = document.createElementNS(SVG_NS, 'path');
      flowPath.setAttribute('d', d);
      flowPath.setAttribute('stroke', `url(#${gradId})`);
      flowPath.setAttribute('marker-end', `url(#${markerId})`);
      flowPath.classList.add('mod-wire-flow');

      g.appendChild(bgPath);
      g.appendChild(flowPath);
      modWiresSvg.appendChild(g);

      wireElements[id] = { bgPath, flowPath, stops, markerPath, amt };
    });
  }

  window.addEventListener('resize', drawModWires);

  // --- 88-Key Full-Scale Piano (A0..C8, MIDI 21..108) & PC Key Mapping ---
  const pianoKeysEl = $('piano-keys');
  let baseOctave = 3; // Active PC range: C3..C4 (MIDI 48..60)
  const PC_KEY_MAP = {
    a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6,
    g: 7, y: 8, h: 9, u: 10, j: 11, k: 12,
  };
  const activePCKeys = new Set();

  function buildKeyboard() {
    pianoKeysEl.innerHTML = '';

    const firstMidi = 21; // A0
    const lastMidi = 108; // C8
    const rangeStart = (baseOctave + 1) * 12;
    const rangeEnd = rangeStart + 12;

    const whiteMidis = [];
    for (let midi = firstMidi; midi <= lastMidi; midi++) {
      const semi = midi % 12;
      if (![1, 3, 6, 8, 10].includes(semi)) whiteMidis.push(midi);
    }
    const whiteCount = whiteMidis.length; // 52 white keys

    whiteMidis.forEach((midi) => {
      const key = document.createElement('button');
      key.type = 'button';
      const inRange = midi >= rangeStart && midi <= rangeEnd;
      key.className = `key-white ${inRange ? 'in-range' : 'out-of-range'}`;
      key.dataset.midi = midi;

      const offset = midi - rangeStart;
      const pcChar = inRange
        ? Object.keys(PC_KEY_MAP).find((k) => PC_KEY_MAP[k] === offset)
        : null;
      const label = midi % 12 === 0 ? `C${Math.floor(midi / 12) - 1}` : '';
      key.innerHTML = pcChar
        ? `<span class="key-shortcut">${pcChar.toUpperCase()}</span>`
        : label
        ? `<span>${label}</span>`
        : '';
      attachKeyEvents(key, midi);
      pianoKeysEl.appendChild(key);
    });

    let whiteSoFar = 0;
    for (let midi = firstMidi; midi <= lastMidi; midi++) {
      const semi = midi % 12;
      const isBlack = [1, 3, 6, 8, 10].includes(semi);
      if (!isBlack) {
        whiteSoFar++;
      } else {
        const key = document.createElement('button');
        key.type = 'button';
        const inRange = midi >= rangeStart && midi <= rangeEnd;
        key.className = `key-black ${inRange ? 'in-range' : 'out-of-range'}`;
        key.dataset.midi = midi;
        const leftPct = (whiteSoFar / whiteCount) * 100 - 0.65;
        key.style.left = `${leftPct}%`;

        const offset = midi - rangeStart;
        const pcChar = inRange
          ? Object.keys(PC_KEY_MAP).find((k) => PC_KEY_MAP[k] === offset)
          : null;
        key.innerHTML = pcChar ? `<span class="key-shortcut">${pcChar.toUpperCase()}</span>` : '';
        attachKeyEvents(key, midi);
        pianoKeysEl.appendChild(key);
      }
    }

    // Floating Left/Right Octave Shift Controls anchored directly beside the active key range
    const startWhiteIdx = whiteMidis.indexOf(rangeStart);
    const endWhiteIdx = whiteMidis.indexOf(rangeEnd);
    if (startWhiteIdx >= 0 && endWhiteIdx >= 0) {
      const leftEdgePct = (startWhiteIdx / whiteCount) * 100;
      const rightEdgePct = ((endWhiteIdx + 1) / whiteCount) * 100;

      const leftBtn = document.createElement('button');
      leftBtn.type = 'button';
      leftBtn.id = 'kbd-oct-down';
      leftBtn.className = 'kbd-oct-pill kbd-oct-left';
      leftBtn.style.left = `calc(${leftEdgePct}% - 6px)`;
      leftBtn.title = '한 옥타브 아래 (Z)';
      leftBtn.disabled = baseOctave <= 1;
      leftBtn.innerHTML = '<span>◀</span><span>Z</span>';
      leftBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      leftBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        shiftOctave(-1);
      });

      const rightBtn = document.createElement('button');
      rightBtn.type = 'button';
      rightBtn.id = 'kbd-oct-up';
      rightBtn.className = 'kbd-oct-pill kbd-oct-right';
      rightBtn.style.left = `calc(${rightEdgePct}% + 6px)`;
      rightBtn.title = '한 옥타브 위 (X)';
      rightBtn.disabled = baseOctave >= 6;
      rightBtn.innerHTML = '<span>X</span><span>▶</span>';
      rightBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      rightBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        shiftOctave(1);
      });

      pianoKeysEl.appendChild(leftBtn);
      pianoKeysEl.appendChild(rightBtn);
    }
  }

  function attachKeyEvents(el, midi) {
    const press = (e) => {
      e.preventDefault();
      ensureAudioStarted();
      if (e.pointerId !== undefined && el.releasePointerCapture) {
        try {
          el.releasePointerCapture(e.pointerId);
        } catch (_) {
          // ignore if not captured
        }
      }
      if (!el.classList.contains('active')) {
        el.classList.add('active');
        synth.noteOn(midi);
        updateNoteDisplay(midi);
      }
    };
    const release = () => {
      if (!el.classList.contains('active')) return;
      el.classList.remove('active');
      synth.noteOff(midi);
    };

    el.addEventListener('pointerdown', press);
    el.addEventListener('pointerenter', (e) => {
      if (e.buttons === 1) press(e);
    });
    el.addEventListener('pointerleave', release);
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
  }

  window.addEventListener('pointerup', () => {
    pianoKeysEl.querySelectorAll('button.active').forEach((btn) => {
      const midi = parseInt(btn.dataset.midi, 10);
      btn.classList.remove('active');
      if (!Number.isNaN(midi)) synth.noteOff(midi);
    });
  });

  function updateNoteDisplay(_midi) {
    updateStageReadouts();
  }

  function shiftOctave(delta) {
    const next = Math.max(1, Math.min(6, baseOctave + delta));
    if (next !== baseOctave) {
      baseOctave = next;
      if (activePCKeys.size > 0 || synth.activeNotes.length > 0) {
        activePCKeys.clear();
        synth.panic();
      }
      buildKeyboard();
    }
  }

  window.addEventListener('keydown', (e) => {
    if (e.repeat || (e.target.tagName === 'INPUT' && e.target.type !== 'range') || e.target.tagName === 'SELECT') return;
    const k = e.key.toLowerCase();
    if (k === 'z') {
      shiftOctave(-1);
      return;
    }
    if (k === 'x') {
      shiftOctave(1);
      return;
    }
    if (PC_KEY_MAP[k] !== undefined && !activePCKeys.has(k)) {
      activePCKeys.add(k);
      ensureAudioStarted();
      const midi = (baseOctave + 1) * 12 + PC_KEY_MAP[k];
      synth.noteOn(midi);
      updateNoteDisplay(midi);
      const keyEl = pianoKeysEl.querySelector(`[data-midi="${midi}"]`);
      if (keyEl) keyEl.classList.add('active');
    }
  });

  window.addEventListener('keyup', (e) => {
    const k = e.key.toLowerCase();
    if (PC_KEY_MAP[k] !== undefined && activePCKeys.has(k)) {
      activePCKeys.delete(k);
      const midi = (baseOctave + 1) * 12 + PC_KEY_MAP[k];
      synth.noteOff(midi);
      const keyEl = pianoKeysEl.querySelector(`[data-midi="${midi}"]`);
      if (keyEl) keyEl.classList.remove('active');
    }
  });

  // --- Presets ---
  const PRESETS = {
    init: {
      voiceCount: 1,
      vco: { type: 'sawtooth', octave: 0, crs: 0, finetune: 0, unison: 1, detune: 20, blend: 75 },
      vcf: { type: 'lowpass', frequency: 1800, Q: 2.5, slope: 12, keytrack: false },
      vca: { level: 0.0 },
      reverb: { bypass: true, decay: 1.8, mix: 0.3 },
      delay: { bypass: true, time: 0.28, feedback: 0.35, mix: 0.25 },
      eg1: { attack: 0.03, decay: 0.3, sustain: 0.65, release: 0.45, aCurve: 0, dCurve: 0, rCurve: 0, target: 'vca-level', amount: 0.8 },
      eg2: { attack: 0.05, decay: 0.4, sustain: 0.25, release: 0.5, aCurve: 0, dCurve: 0, rCurve: 0, target: 'none', amount: 0.0 },
      lfo1: { type: 'sine', rate: 1.0, unipolar: false, target: 'none', amount: 0.0 },
    },
    warmPad: {
      voiceCount: 6,
      vco: { type: 'sawtooth', octave: 0, crs: 0, finetune: 4, unison: 5, detune: 32, blend: 80 },
      vcf: { type: 'lowpass', frequency: 950, Q: 1.8, slope: 12, keytrack: true },
      vca: { level: 0.0 },
      reverb: { bypass: false, decay: 3.0, mix: 0.42 },
      delay: { bypass: true, time: 0.35, feedback: 0.3, mix: 0.2 },
      eg1: { attack: 0.65, decay: 0.8, sustain: 0.75, release: 1.4, aCurve: 0, dCurve: -0.5, rCurve: -0.5, target: 'vca-level', amount: 1.0 },
      eg2: { attack: 0.8, decay: 1.0, sustain: 0.4, release: 1.2, aCurve: 0, dCurve: -0.5, rCurve: -0.5, target: 'vcf-freq', amount: 0.45 },
      lfo1: { type: 'sine', rate: 3.2, unipolar: false, target: 'vco-finetune', amount: 0.12 },
    },
    acidBass: {
      voiceCount: 1,
      vco: { type: 'square', octave: -1, crs: 0, finetune: 0, unison: 1, detune: 0, blend: 50 },
      vcf: { type: 'lowpass', frequency: 380, Q: 11.5, slope: 24, keytrack: true },
      vca: { level: 0.0 },
      reverb: { bypass: true, decay: 1.4, mix: 0.2 },
      delay: { bypass: false, time: 0.24, feedback: 0.35, mix: 0.22 },
      eg1: { attack: 0.01, decay: 0.3, sustain: 0.2, release: 0.15, aCurve: 0, dCurve: -1.4, rCurve: -1.2, target: 'vca-level', amount: 1.0 },
      eg2: { attack: 0.01, decay: 0.28, sustain: 0.05, release: 0.15, aCurve: 0, dCurve: -1.4, rCurve: -1.2, target: 'vcf-freq', amount: 0.85 },
      lfo1: { type: 'sine', rate: 5.0, unipolar: false, target: 'none', amount: 0 },
    },
    vibratoLead: {
      voiceCount: 1,
      vco: { type: 'triangle', octave: 1, crs: 0, finetune: 0, unison: 2, detune: 12, blend: 65 },
      vcf: { type: 'lowpass', frequency: 3400, Q: 3.0, slope: 12, keytrack: true },
      vca: { level: 0.0 },
      reverb: { bypass: false, decay: 1.6, mix: 0.22 },
      delay: { bypass: false, time: 0.32, feedback: 0.3, mix: 0.2 },
      eg1: { attack: 0.02, decay: 0.2, sustain: 0.85, release: 0.35, aCurve: 0, dCurve: -0.5, rCurve: -0.5, target: 'vca-level', amount: 1.0 },
      eg2: { attack: 0.02, decay: 0.3, sustain: 0.5, release: 0.3, aCurve: 0, dCurve: -0.5, rCurve: -0.5, target: 'none', amount: 0 },
      lfo1: { type: 'sine', rate: 5.8, unipolar: false, target: 'vco-finetune', amount: 0.22 },
    },
    wobbleFilter: {
      voiceCount: 1,
      vco: { type: 'sawtooth', octave: -1, crs: 0, finetune: 0, unison: 3, detune: 18, blend: 70 },
      vcf: { type: 'lowpass', frequency: 650, Q: 8.5, slope: 24, keytrack: false },
      vca: { level: 0.0 },
      reverb: { bypass: true, decay: 1.6, mix: 0.2 },
      delay: { bypass: true, time: 0.28, feedback: 0.3, mix: 0.2 },
      eg1: { attack: 0.02, decay: 0.2, sustain: 0.9, release: 0.3, aCurve: 0, dCurve: -0.5, rCurve: -0.5, target: 'vca-level', amount: 1.0 },
      eg2: { attack: 0.05, decay: 0.4, sustain: 0.3, release: 0.4, aCurve: 0, dCurve: -0.5, rCurve: -0.5, target: 'none', amount: 0 },
      lfo1: { type: 'sine', rate: 3.8, unipolar: false, target: 'vcf-freq', amount: 0.75 },
    },
    pluck: {
      voiceCount: 6,
      vco: { type: 'sawtooth', octave: 0, crs: 0, finetune: 0, unison: 3, detune: 24, blend: 75 },
      vcf: { type: 'lowpass', frequency: 450, Q: 4.0, slope: 12, keytrack: true },
      vca: { level: 0.0 },
      reverb: { bypass: false, decay: 2.0, mix: 0.32 },
      delay: { bypass: false, time: 0.26, feedback: 0.32, mix: 0.24 },
      eg1: { attack: 0.005, decay: 0.24, sustain: 0.0, release: 0.18, aCurve: 0, dCurve: -1.4, rCurve: -1.2, target: 'vca-level', amount: 1.0 },
      eg2: { attack: 0.005, decay: 0.2, sustain: 0.0, release: 0.18, aCurve: 0, dCurve: -1.4, rCurve: -1.2, target: 'vcf-freq', amount: 0.9 },
      lfo1: { type: 'sine', rate: 4.0, unipolar: false, target: 'none', amount: 0 },
    },
  };

  function applyPreset(name) {
    const p = PRESETS[name];
    if (!p) return;

    synth.setVCO('type', p.vco.type);
    synth.setVCO('octave', p.vco.octave);
    synth.setVCO('crs', p.vco.crs);
    synth.setVCO('finetune', p.vco.finetune);
    synth.setVCO('unison', p.vco.unison);
    synth.setVCO('detune', p.vco.detune);
    synth.setVCO('blend', p.vco.blend);
    vcoWaveGroup.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.wave === p.vco.type));
    vcoOctave.value = p.vco.octave;
    vcoOctaveVal.textContent = p.vco.octave > 0 ? `+${p.vco.octave}` : `${p.vco.octave}`;
    vcoCrs.value = p.vco.crs;
    vcoCrsVal.textContent = p.vco.crs > 0 ? `+${p.vco.crs.toFixed(2)}` : p.vco.crs.toFixed(2);
    vcoFinetune.value = p.vco.finetune;
    vcoFinetuneVal.textContent = p.vco.finetune > 0 ? `+${p.vco.finetune} ¢` : `${p.vco.finetune} ¢`;
    vcoUnison.value = p.vco.unison;
    vcoUnisonVal.textContent = `${p.vco.unison}`;
    vcoDetune.value = p.vco.detune;
    vcoDetuneVal.textContent = `${p.vco.detune}%`;
    vcoBlend.value = p.vco.blend;
    vcoBlendVal.textContent = `${p.vco.blend}%`;

    synth.setVCF('type', p.vcf.type);
    synth.setVCF('frequency', p.vcf.frequency);
    synth.setVCF('Q', p.vcf.Q);
    const slope = p.vcf.slope || 12;
    synth.setVCF('slope', slope);
    const keytrack = Boolean(p.vcf.keytrack);
    synth.setVCF('keytrack', keytrack);
    const vcfBypass = Boolean(p.vcf.bypass);
    synth.setVCF('bypass', vcfBypass);
    vcfTypeGroup.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.ftype === p.vcf.type));
    if (vcfSlopeGroup) {
      vcfSlopeGroup.querySelectorAll('button').forEach((b) => b.classList.toggle('active', parseInt(b.dataset.slope, 10) === slope));
    }
    if (vcfKeytrackBtn) {
      vcfKeytrackBtn.classList.toggle('active', keytrack);
      vcfKeytrackBtn.setAttribute('aria-pressed', String(keytrack));
    }
    if (vcfBypassBtn && vcfCard) {
      vcfCard.classList.toggle('bypassed', vcfBypass);
      if (vcfMonitorWrap) vcfMonitorWrap.classList.toggle('bypassed', vcfBypass);
      vcfBypassBtn.classList.toggle('active', vcfBypass);
      vcfBypassBtn.setAttribute('aria-pressed', String(vcfBypass));
    }
    vcfFreq.value = freqToNorm(p.vcf.frequency);
    vcfFreqVal.textContent = `${p.vcf.frequency} Hz`;
    vcfQ.value = p.vcf.Q;
    vcfQVal.textContent = p.vcf.Q.toFixed(1);

    synth.setVCA('level', p.vca.level);
    vcaLevel.value = p.vca.level;
    vcaLevelVal.textContent = `${Math.round(p.vca.level * 100)}%`;

    // Sync Voice Mode (Mono / Poly)
    const vc = p.voiceCount || 1;
    if (vc > 1) {
      if (voiceSelect) voiceSelect.value = String(vc);
      syncVoiceModeUI('poly');
    } else {
      syncVoiceModeUI('mono');
    }

    // Sync FX (Reverb & Delay)
    const rev = p.reverb || { bypass: true, decay: 1.8, mix: 0.3 };
    synth.setReverb('bypass', rev.bypass);
    synth.setReverb('decay', rev.decay);
    synth.setReverb('mix', rev.mix);
    if (reverbCard && reverbBypassBtn) {
      reverbCard.classList.toggle('bypassed', rev.bypass);
      reverbBypassBtn.classList.toggle('active', rev.bypass);
      reverbBypassBtn.setAttribute('aria-pressed', String(rev.bypass));
    }
    if (reverbDecay) {
      reverbDecay.value = rev.decay;
      reverbDecayVal.textContent = `${rev.decay.toFixed(1)}s`;
    }
    if (reverbMix) {
      reverbMix.value = rev.mix;
      reverbMixVal.textContent = `${Math.round(rev.mix * 100)}%`;
    }

    const del = p.delay || { bypass: true, time: 0.28, feedback: 0.35, mix: 0.25 };
    synth.setDelay('bypass', del.bypass);
    synth.setDelay('time', del.time);
    synth.setDelay('feedback', del.feedback);
    synth.setDelay('mix', del.mix);
    if (delayCard && delayBypassBtn) {
      delayCard.classList.toggle('bypassed', del.bypass);
      delayBypassBtn.classList.toggle('active', del.bypass);
      delayBypassBtn.setAttribute('aria-pressed', String(del.bypass));
    }
    if (delayTime) {
      delayTime.value = del.time;
      delayTimeVal.textContent = `${Math.round(del.time * 1000)}ms`;
    }
    if (delayFeedback) {
      delayFeedback.value = del.feedback;
      delayFeedbackVal.textContent = `${Math.round(del.feedback * 100)}%`;
    }
    if (delayMix) {
      delayMix.value = del.mix;
      delayMixVal.textContent = `${Math.round(del.mix * 100)}%`;
    }

    ['eg1', 'eg2'].forEach((id) => {
      const ep = p[id];
      synth.setEG(id, 'aCurve', ep.aCurve ?? 0);
      synth.setEG(id, 'dCurve', ep.dCurve ?? 0);
      synth.setEG(id, 'rCurve', ep.rCurve ?? 0);
      Object.entries(ep).forEach(([k, v]) => synth.setEG(id, k, v));
      $(`${id}-amount`).value = ep.amount;
      $(`${id}-amount-val`).textContent = `${Math.round(ep.amount * 100)}%`;
      $(`${id}-a`).value = ep.attack;
      $(`${id}-a-val`).textContent = `${Math.round(ep.attack * 1000)}ms`;
      $(`${id}-d`).value = ep.decay;
      $(`${id}-d-val`).textContent = `${Math.round(ep.decay * 1000)}ms`;
      $(`${id}-s`).value = ep.sustain;
      $(`${id}-s-val`).textContent = `${Math.round(ep.sustain * 100)}%`;
      $(`${id}-r`).value = ep.release;
      $(`${id}-r-val`).textContent = `${Math.round(ep.release * 1000)}ms`;
      autoFitEgScale(id, true);
    });

    LFO_IDS.forEach((id) => {
      const lp = p[id] || { type: 'sine', rate: 1.0, unipolar: false, target: 'none', amount: 0.0 };
      Object.entries(lp).forEach(([k, v]) => synth.setLFO(id, k, v));
      $(`${id}-amount`).value = lp.amount;
      $(`${id}-amount-val`).textContent = `${Math.round(lp.amount * 100)}%`;
      $(`${id}-wave-group`).querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.wave === lp.type));
      $(`${id}-rate`).value = lp.rate;
      $(`${id}-rate-val`).textContent = `${lp.rate.toFixed(1)} Hz`;
      const lfoRo = $(`${id}-readout`);
      if (lfoRo) lfoRo.textContent = `${lp.rate.toFixed(1)} Hz`;
      const isUni = Boolean(lp.unipolar);
      const polBtn = $(`${id}-polarity-btn`);
      if (polBtn) {
        polBtn.textContent = isUni ? 'UNI' : 'BI';
        polBtn.classList.toggle('unipolar', isUni);
      }
    });

    updateStageReadouts();
    refreshRoutingUI();
  }

  // =========================================================================
  // 1. SERUM-STYLE INTERNAL MODULE DISPLAYS
  // =========================================================================

  function evalWaveShape(type, phase) {
    // phase in [0, 1)
    if (type === 'sine') return Math.sin(phase * Math.PI * 2);
    if (type === 'triangle') {
      return phase < 0.25
        ? phase * 4
        : phase < 0.75
        ? 2 - phase * 4
        : phase * 4 - 4;
    }
    if (type === 'square') return phase < 0.5 ? 1 : -1;
    // sawtooth
    return 2 * phase - 1;
  }

  function drawDisplayGrid(ctx, w, h) {
    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.moveTo(w / 2, 0);
    ctx.lineTo(w / 2, h);
    ctx.stroke();
  }

  // VCO Serum-style Wave Shape (with live pitch & unison voices visualization)
  function drawVCOView(nowSec) {
    const canvas = $('canvas-vco-view');
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    drawDisplayGrid(ctx, w, h);

    const vp = synth.params.vco;
    const waveType = vp.type;
    const cycles = 2;

    // Live modulated pitch, unison count, detune & blend
    let modCents = 0;
    let modUnison = 0;
    let modDetune = 0;
    let modBlend = 0;
    if (synth.isInitialized) {
      MOD_IDS.forEach((id) => {
        const tgt = synth.params[id].target;
        const amt = synth.params[id].amount;
        if (Math.abs(amt) <= 0) return;
        const lvl = synth.getInstantLevel(id);
        if (tgt === 'vco-octave') modCents += lvl * amt * 2400;
        else if (tgt === 'vco-crs') modCents += lvl * amt * 2400;
        else if (tgt === 'vco-finetune') modCents += lvl * amt * 100;
        else if (tgt === 'vco-unison') modUnison += lvl * amt * 6;
        else if (tgt === 'vco-detune') modDetune += lvl * amt * 100;
        else if (tgt === 'vco-blend') modBlend += lvl * amt * 100;
      });
    }

    const effUnison = Math.max(1, Math.min(7, Math.round(vp.unison + modUnison)));
    const effDetune = Math.max(0, Math.min(100, vp.detune + modDetune));
    const effBlend = Math.max(0, Math.min(100, vp.blend + modBlend));
    const totalSemi = vp.octave * 12 + vp.crs + (vp.finetune + modCents) / 100;
    const effFreq = synth.currentFrequency * Math.pow(2, totalSemi / 12);
    const vcoRo = $('vco-readout');
    if (vcoRo) {
      const waveLabel = waveType.charAt(0).toUpperCase() + waveType.slice(1);
      vcoRo.textContent = `${waveLabel}${effUnison > 1 ? ` · ${effUnison}v` : ''} · ${effFreq.toFixed(1)} Hz`;
    }

    // Sub-unison ghost waves behind center voice
    if (effUnison > 1) {
      const positions = synth._getUnisonPositions(effUnison);
      const blendAlpha = 0.12 + 0.38 * (effBlend / 100);
      ctx.save();
      ctx.strokeStyle = `rgba(76, 201, 240, ${blendAlpha.toFixed(2)})`;
      ctx.lineWidth = 1.3;
      for (let i = 1; i < positions.length; i++) {
        const pos = positions[i];
        const phaseOffset = pos * (effDetune / 100) * 0.14 + pos * Math.sin(nowSec * 1.8) * (effDetune / 100) * 0.05;
        ctx.beginPath();
        for (let x = 0; x <= w; x++) {
          const ph = (((x / w) * cycles + phaseOffset) % 1 + 1) % 1;
          const val = evalWaveShape(waveType, ph);
          const y = h / 2 - val * (h * 0.36);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.beginPath();
    for (let x = 0; x <= w; x++) {
      const phase = ((x / w) * cycles) % 1;
      const val = evalWaveShape(waveType, phase);
      const y = h / 2 - val * (h * 0.36);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }

    // Fill under curve
    ctx.save();
    ctx.lineTo(w, h / 2);
    ctx.lineTo(0, h / 2);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(76, 201, 240, 0.26)');
    grad.addColorStop(1, 'rgba(76, 201, 240, 0.02)');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = '#4cc9f0';
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }

  // VCF Serum-style Frequency-Domain Response Curve
  const freqBins = new Float32Array(128);
  const magResponse = new Float32Array(128);
  const phaseResponse = new Float32Array(128);
  for (let i = 0; i < 128; i++) {
    freqBins[i] = 20 * Math.pow(20000 / 20, i / 127);
  }

  function computeBiquadMag(type, freq, cutoff, Q, slope = 12) {
    // Analytical 2nd-order filter magnitude scaled by slope (6/12/18/24 dB/oct)
    const ratio = freq / cutoff;
    const r2 = ratio * ratio;
    const qTerm = ratio / Math.max(0.2, Q);
    const denom = Math.sqrt(Math.pow(1 - r2, 2) + qTerm * qTerm);
    let baseMag;
    if (type === 'lowpass') baseMag = 1 / denom;
    else if (type === 'highpass') baseMag = r2 / denom;
    else if (type === 'notch') baseMag = Math.abs(1 - r2) / denom;
    else baseMag = qTerm / denom; // bandpass
    return Math.pow(baseMag, slope / 12);
  }

  function drawVCFView() {
    const canvas = $('canvas-vcf-view');
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, w, h);

    // Log frequency grid lines (20Hz-20kHz) + Y-axis dB reference lines above & below 0dB
    const zeroDbY = h * 0.36;
    const dbToY = (db) => {
      if (db >= 0) return zeroDbY - (Math.min(18, db) / 18) * (zeroDbY - 6);
      return zeroDbY + (Math.min(1, Math.abs(db) / 40)) * (h - 1 - zeroDbY);
    };

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    [50, 200, 500, 2000, 5000].forEach((hz) => {
      const gx = (Math.log(hz / 20) / Math.log(20000 / 20)) * w;
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
    });
    // Horizontal dB reference lines above 0dB (+12dB, +6dB) and below 0dB (-12dB, -24dB)
    [12, 6, -12, -24].forEach((db) => {
      const gy = dbToY(db);
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
    });
    ctx.stroke();

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.beginPath();
    ctx.moveTo(0, zeroDbY);
    ctx.lineTo(w, zeroDbY);
    [100, 1000, 10000].forEach((hz) => {
      const gx = (Math.log(hz / 20) / Math.log(20000 / 20)) * w;
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
    });
    ctx.stroke();

    ctx.save();
    ctx.font = '8px JetBrains Mono, monospace';
    ctx.fillStyle = 'rgba(148, 172, 214, 0.46)';
    ctx.fillText('+12', 3, dbToY(12) - 2);
    ctx.fillStyle = 'rgba(148, 172, 214, 0.58)';
    ctx.fillText('0dB', 3, zeroDbY - 3);
    ctx.fillStyle = 'rgba(148, 172, 214, 0.42)';
    ctx.fillText('-12', 3, dbToY(-12) - 2);
    ctx.fillText('-24', 3, dbToY(-24) - 2);
    ctx.font = '8.5px JetBrains Mono, monospace';
    ctx.fillStyle = 'rgba(148, 172, 214, 0.48)';
    [
      [50, '50'],
      [100, '100'],
      [500, '500'],
      [1000, '1k'],
      [5000, '5k'],
      [10000, '10k'],
    ].forEach(([hz, lbl]) => {
      const gx = (Math.log(hz / 20) / Math.log(20000 / 20)) * w;
      ctx.fillText(lbl, Math.min(w - 18, gx + 2), h - 3);
    });
    ctx.restore();

    // Compute live modulated cutoff frequency in cents & Q
    let modCents = 0;
    let modQ = 0;
    if (synth.isInitialized) {
      MOD_IDS.forEach((id) => {
        const tgt = synth.params[id].target;
        const amt = synth.params[id].amount;
        if (Math.abs(amt) <= 0) return;
        if (tgt === 'vcf-freq' || tgt === 'vcf') {
          const scale = id.startsWith('eg') ? 4800 : 2400;
          modCents += synth.getInstantLevel(id) * amt * scale;
        } else if (tgt === 'vcf-q') {
          modQ += synth.getInstantLevel(id) * amt * 10;
        }
      });
    }
    const ktRatio = synth.params.vcf.keytrack
      ? (synth.currentFrequency * Math.pow(2, synth.params.vco.octave)) / 261.625565
      : 1.0;
    const baseCutoff = Math.max(20, Math.min(20000, synth.params.vcf.frequency * ktRatio));
    const effectiveCutoff = Math.max(20, Math.min(20000, baseCutoff * Math.pow(2, modCents / 1200)));
    const effectiveQ = Math.max(0.5, Math.min(18, synth.params.vcf.Q + modQ));
    const vcfRo = $('vcf-readout');
    if (vcfRo) {
      const ftypeShort = { lowpass: 'LPF', highpass: 'HPF', bandpass: 'BPF', notch: 'NOTCH' }[synth.params.vcf.type] || 'LPF';
      vcfRo.textContent = `${ftypeShort} · ${Math.round(effectiveCutoff)} Hz`;
    }

    const slope = synth.params.vcf.slope || 12;
    const isBypassed = Boolean(synth.params.vcf.bypass);
    for (let i = 0; i < 128; i++) {
      magResponse[i] = isBypassed
        ? 1.0
        : computeBiquadMag(
            synth.params.vcf.type,
            freqBins[i],
            effectiveCutoff,
            effectiveQ,
            slope
          );
    }

    const traceResponse = () => {
      ctx.beginPath();
      for (let i = 0; i < 128; i++) {
        const x = (i / 127) * w;
        const db = 20 * Math.log10(Math.max(0.0001, magResponse[i]));
        // Map +18dB -> top(6), 0dB -> zeroDbY, -40dB -> h; allow Stop Band to drop cleanly below canvas floor
        let y;
        if (db >= 0) {
          y = zeroDbY - (Math.min(18, db) / 18) * (zeroDbY - 6);
        } else {
          const dropFrac = Math.abs(db) / 40;
          y = Math.min(h + 10, zeroDbY + dropFrac * (h - zeroDbY));
        }
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    };

    // Fill under curve
    traceResponse();
    ctx.save();
    ctx.lineTo(w, h + 10);
    ctx.lineTo(0, h + 10);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, isBypassed ? 'rgba(148, 163, 184, 0.14)' : 'rgba(76, 201, 240, 0.32)');
    grad.addColorStop(1, isBypassed ? 'rgba(148, 163, 184, 0.01)' : 'rgba(76, 201, 240, 0.02)');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    // Stroke only the frequency response curve (no stray vertical blue line on x=0 or floor)
    traceResponse();
    ctx.strokeStyle = isBypassed ? 'rgba(148, 163, 184, 0.55)' : '#4cc9f0';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Base cutoff dashed marker when modulated
    if (Math.abs(modCents) > 15) {
      const baseX = (Math.log(Math.max(20, baseCutoff) / 20) / Math.log(20000 / 20)) * w;
      ctx.strokeStyle = 'rgba(76, 201, 240, 0.38)';
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(baseX, 0);
      ctx.lineTo(baseX, h);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Live modulated cutoff indicator dot
    const cutoffX = (Math.log(effectiveCutoff / 20) / Math.log(20000 / 20)) * w;
    ctx.fillStyle = '#4cc9f0';
    ctx.beginPath();
    ctx.arc(cutoffX, zeroDbY, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  // VCA Serum-style Gain / Output Level Display (Smoothed RMS)
  const vcaScopeBuf = new Float32Array(2048);
  let smoothedVcaRms = 0;
  function drawVCAView() {
    const canvas = $('canvas-vca-view');
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    drawDisplayGrid(ctx, w, h);

    let posMod = 0;
    let liveMod = 0;
    MOD_IDS.forEach((id) => {
      const tgt = synth.params[id].target;
      if ((tgt === 'vca-level' || tgt === 'vca') && Math.abs(synth.params[id].amount) > 0) {
        const amt = synth.params[id].amount;
        const scale = id.startsWith('eg') ? 1.0 : 0.5;
        if (id.startsWith('eg') || synth.params[id].unipolar) {
          if (amt > 0) posMod += amt * scale;
        } else {
          posMod += Math.abs(amt) * scale;
        }
        if (synth.isInitialized) {
          liveMod += synth.getInstantLevel(id) * amt * scale;
        }
      }
    });
    const baseLevel = synth.params.vca.level;
    const liveGain = Math.max(0, Math.min(1, baseLevel + liveMod));
    $('vca-readout').textContent = `${Math.round(liveGain * 100)}%`;

    const peakCeiling = Math.max(0, Math.min(1, baseLevel + posMod));
    const ceilingY = h - 8 - peakCeiling * (h - 16);

    // Peak modulated ceiling line
    ctx.strokeStyle = 'rgba(76, 201, 240, 0.45)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, ceilingY);
    ctx.lineTo(w, ceilingY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Compute live RMS over 2048 samples (~42ms) and smooth exponentially
    let rms = 0;
    if (synth.getAnalyserData('vca', vcaScopeBuf)) {
      let sum = 0;
      for (let i = 0; i < vcaScopeBuf.length; i++) sum += vcaScopeBuf[i] * vcaScopeBuf[i];
      rms = Math.min(1, Math.sqrt(sum / vcaScopeBuf.length) * 1.6);
    }
    smoothedVcaRms += (rms - smoothedVcaRms) * 0.22;
    if (smoothedVcaRms < 0.002) smoothedVcaRms = 0;

    const barW = w * 0.65;
    const barX = (w - barW) / 2;
    const barH = smoothedVcaRms * (h - 16);

    const grad = ctx.createLinearGradient(0, h, 0, 8);
    grad.addColorStop(0, 'rgba(76, 201, 240, 0.22)');
    grad.addColorStop(1, '#4cc9f0');
    ctx.fillStyle = grad;
    ctx.fillRect(barX, h - 8 - barH, barW, barH);

    // Base level subtle reference marker
    if (baseLevel > 0.01) {
      const baseY = h - 8 - baseLevel * (h - 16);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(barX, baseY);
      ctx.lineTo(barX + barW, baseY);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(76, 201, 240, 0.35)';
    ctx.strokeRect(barX, 8, barW, h - 16);
  }

  // EG ADSR Curve Display + Interactive Breakpoint & Curve Editing
  function evalEgAtSec(p, t) {
    const a = Math.max(0, p.attack);
    const d = Math.max(0.01, p.decay);
    const r = Math.max(0.01, p.release);
    if (t <= 0) return 0;
    if (a > 0 && t <= a) {
      const u = t / a;
      return Math.pow(u, Math.pow(2, p.aCurve || 0));
    }
    if (t <= a + d) {
      const u = (t - a) / d;
      return 1 - (1 - p.sustain) * Math.pow(u, Math.pow(2, p.dCurve || 0));
    }
    if (t <= a + d + EG_SUSTAIN_HOLD_SEC) {
      return p.sustain;
    }
    if (t <= a + d + EG_SUSTAIN_HOLD_SEC + r) {
      const u = (t - a - d - EG_SUSTAIN_HOLD_SEC) / r;
      return p.sustain * (1 - Math.pow(u, Math.pow(2, p.rCurve || 0)));
    }
    return 0;
  }

  function setupEgCanvasInteraction(id) {
    const canvas = $(`canvas-${id}-view`);
    const pad = 8;
    let dragMode = null; // 'a' | 'd' | 's' | 'r' | 'aCurve' | 'dCurve' | 'rCurve'
    let dragMaxSec = 2.0;
    let startY = 0;
    let startCurve = 0;

    const getCanvasCoords = (e) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / rect.width) * canvas.width,
        y: ((e.clientY - rect.top) / rect.height) * canvas.height,
      };
    };

    const syncSlider = (key, val) => {
      synth.setEG(id, key, val);
      if (key === 'attack') {
        $(`${id}-a`).value = val;
        $(`${id}-a-val`).textContent = `${Math.round(val * 1000)}ms`;
      } else if (key === 'decay') {
        $(`${id}-d`).value = val;
        $(`${id}-d-val`).textContent = `${Math.round(val * 1000)}ms`;
      } else if (key === 'sustain') {
        $(`${id}-s`).value = val;
        $(`${id}-s-val`).textContent = `${Math.round(val * 100)}%`;
      } else if (key === 'release') {
        $(`${id}-r`).value = val;
        $(`${id}-r-val`).textContent = `${Math.round(val * 1000)}ms`;
      }
    };

    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const { x, y } = getCanvasCoords(e);
      const w = canvas.width;
      const h = canvas.height;
      const usableW = w - pad * 2;
      const usableH = h - pad * 2;
      dragMaxSec = egViewMaxSec[id] || 2.0;
      const p = synth.params[id];

      const tA = Math.max(0, p.attack);
      const tD = tA + p.decay;
      const hasSustain = p.sustain > 0.002;
      const tS = tD + EG_SUSTAIN_HOLD_SEC;
      const tR = tS + p.release;

      const xA = pad + (tA / dragMaxSec) * usableW;
      const yA = pad;
      const xD = pad + (tD / dragMaxSec) * usableW;
      const yS = h - pad - p.sustain * usableH;
      const xS = pad + (tS / dragMaxSec) * usableW;
      const xR = pad + (tR / dragMaxSec) * usableW;
      const y0 = h - pad;

      const dist = (px, py) => Math.hypot(x - px, y - py);
      if (dist(xA, yA) <= 13) dragMode = 'a';
      else if (dist(xD, yS) <= 13) dragMode = 'd';
      else if (hasSustain && dist(xS, yS) <= 13) dragMode = 's';
      else if (hasSustain && dist(xR, y0) <= 13) dragMode = 'r';
      else if (x < xA) {
        dragMode = 'aCurve';
        startY = y;
        startCurve = p.aCurve || 0;
      } else if (x < xD) {
        dragMode = 'dCurve';
        startY = y;
        startCurve = p.dCurve || 0;
      } else if (hasSustain && x > xS && x < xR) {
        dragMode = 'rCurve';
        startY = y;
        startCurve = p.rCurve || 0;
      }
      if (dragMode) canvas.setPointerCapture(e.pointerId);
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!dragMode) return;
      const { x, y } = getCanvasCoords(e);
      const w = canvas.width;
      const h = canvas.height;
      const usableW = w - pad * 2;
      const usableH = h - pad * 2;
      const p = synth.params[id];
      const tAtX = Math.max(0, ((x - pad) / usableW) * dragMaxSec);

      if (dragMode === 'a') {
        syncSlider('attack', Math.max(0, Math.min(2.0, tAtX)));
      } else if (dragMode === 'd') {
        const newD = Math.max(0.01, Math.min(2.0, tAtX - p.attack));
        const newS = Math.max(0, Math.min(1, (h - pad - y) / usableH));
        syncSlider('decay', newD);
        syncSlider('sustain', newS);
      } else if (dragMode === 's') {
        const newS = Math.max(0, Math.min(1, (h - pad - y) / usableH));
        syncSlider('sustain', newS);
      } else if (dragMode === 'r') {
        const newR = Math.max(0.01, Math.min(3.0, tAtX - (p.attack + p.decay + EG_SUSTAIN_HOLD_SEC)));
        syncSlider('release', newR);
      } else if (dragMode === 'aCurve') {
        // Dragging UP bends curve upward (Log < 0); DOWN bends downward (Exp > 0)
        const delta = (y - startY) / 28;
        synth.setEG(id, 'aCurve', Math.max(-3.5, Math.min(3.5, startCurve + delta)));
      } else if (dragMode === 'dCurve' || dragMode === 'rCurve') {
        // For falling segments, dragging UP bows upward (curve > 0), DOWN bows downward (curve < 0)
        const delta = (startY - y) / 28;
        synth.setEG(id, dragMode, Math.max(-3.5, Math.min(3.5, startCurve + delta)));
      }
    });

    const endDrag = () => {
      if (dragMode && !dragMode.endsWith('Curve')) {
        autoFitEgScale(id);
      }
      dragMode = null;
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);

    canvas.addEventListener('dblclick', (e) => {
      const { x } = getCanvasCoords(e);
      const w = canvas.width;
      const usableW = w - pad * 2;
      const maxSec = egViewMaxSec[id] || 2.0;
      const p = synth.params[id];
      const hasSustain = p.sustain > 0.002;
      const xA = pad + (p.attack / maxSec) * usableW;
      const xD = pad + ((p.attack + p.decay) / maxSec) * usableW;
      const xS = pad + ((p.attack + p.decay + EG_SUSTAIN_HOLD_SEC) / maxSec) * usableW;
      if (x < xA) synth.setEG(id, 'aCurve', 0);
      else if (x < xD) synth.setEG(id, 'dCurve', 0);
      else if (hasSustain && x > xS && x < pad + ((p.attack + p.decay + EG_SUSTAIN_HOLD_SEC + p.release) / maxSec) * usableW) {
        synth.setEG(id, 'rCurve', 0);
      }
    });
  }

  setupEgCanvasInteraction('eg1');
  setupEgCanvasInteraction('eg2');

  function drawEGView(canvasId, id, nowMs) {
    const canvas = $(canvasId);
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#06070a';
    ctx.fillRect(0, 0, w, h);

    const pad = 8;
    const usableW = w - pad * 2;
    const usableH = h - pad * 2;
    // Smoothly ease X-axis scale toward target (extra gentle when Sustain toggles 0% <-> >0%)
    const targetSec = egViewTargetSec[id] || 1.3;
    const curSec = egViewMaxSec[id] || targetSec;
    if (Math.abs(targetSec - curSec) < 0.004) {
      egViewMaxSec[id] = targetSec;
      egScaleLerpRate[id] = 0.24;
    } else {
      egViewMaxSec[id] = curSec + (targetSec - curSec) * (egScaleLerpRate[id] || 0.24);
    }
    const MAX_EG_SEC = Math.max(0.5, egViewMaxSec[id]);

    // Adaptive vertical time gridlines & labels (always visible even at 500ms min scale)
    const gridStepSec =
      MAX_EG_SEC <= 0.7 ? 0.1 :
      MAX_EG_SEC <= 1.35 ? 0.25 :
      MAX_EG_SEC <= 2.5 ? 0.5 : 1.0;

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.13)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    for (let t = gridStepSec; t < MAX_EG_SEC - 0.01; t += gridStepSec) {
      const gx = pad + (t / MAX_EG_SEC) * usableW;
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
    }
    ctx.stroke();

    ctx.save();
    ctx.font = '8px JetBrains Mono, monospace';
    ctx.fillStyle = 'rgba(148, 172, 214, 0.48)';
    const fmtGridTime = (sec) => {
      const ms = Math.round(sec * 1000);
      if (ms < 1000) return `${ms}ms`;
      return ms % 1000 === 0 ? `${ms / 1000}s` : `${(ms / 1000).toFixed(1)}s`;
    };
    let lastLabelX = -30;
    for (let t = gridStepSec; t < MAX_EG_SEC - 0.01; t += gridStepSec) {
      const gx = pad + (t / MAX_EG_SEC) * usableW;
      if (gx - lastLabelX >= 28 && gx < w - 28) {
        ctx.fillText(fmtGridTime(t), gx + 2, h - 3);
        lastLabelX = gx;
      }
    }
    // Right-edge scale indicator so current full X-axis range is always clear
    const maxLbl = fmtGridTime(MAX_EG_SEC);
    ctx.fillStyle = 'rgba(148, 172, 214, 0.56)';
    ctx.textAlign = 'right';
    ctx.fillText(maxLbl, w - 3, 10);
    ctx.restore();

    const p = synth.params[id];
    const pal = MOD_PALETTES[id];
    const hasSustain = p.sustain > 0.002;
    const tA = Math.max(0, p.attack);
    const tD = tA + p.decay;
    const tS = tD + EG_SUSTAIN_HOLD_SEC;
    const tR = tS + p.release;
    const tFinish = hasSustain ? tR : tD;
    const tEnd = Math.min(MAX_EG_SEC, tFinish);
    const xEnd = pad + (tEnd / MAX_EG_SEC) * usableW;

    const traceCurve = () => {
      ctx.beginPath();
      ctx.moveTo(pad, h - pad);
      if (tA === 0) {
        ctx.lineTo(pad, pad);
      } else {
        const aSteps = 24;
        for (let i = 1; i <= aSteps; i++) {
          const t = Math.min(tEnd, (i / aSteps) * tA);
          const val = evalEgAtSec(p, t);
          ctx.lineTo(pad + (t / MAX_EG_SEC) * usableW, h - pad - val * usableH);
          if (t >= tEnd) return;
        }
      }
      const remSteps = 72;
      const tStart = tA;
      const span = Math.max(0.001, tEnd - tStart);
      for (let i = 1; i <= remSteps; i++) {
        const t = tStart + (i / remSteps) * span;
        const val = i === remSteps && tEnd >= tFinish ? 0 : evalEgAtSec(p, t);
        ctx.lineTo(pad + (t / MAX_EG_SEC) * usableW, h - pad - val * usableH);
      }
    };

    traceCurve();
    ctx.save();
    ctx.lineTo(xEnd, h - pad);
    ctx.lineTo(pad, h - pad);
    ctx.closePath();
    const fillGrad = ctx.createLinearGradient(0, h - pad, 0, pad);
    fillGrad.addColorStop(0, pal.fillLow);
    fillGrad.addColorStop(0.5, 'rgba(190, 120, 255, 0.22)');
    fillGrad.addColorStop(1, pal.fillHigh);
    ctx.fillStyle = fillGrad;
    ctx.fill();
    ctx.restore();

    traceCurve();
    const strokeGrad = ctx.createLinearGradient(0, h - pad, 0, pad);
    strokeGrad.addColorStop(0, pal.low);
    strokeGrad.addColorStop(0.5, '#be78ff');
    strokeGrad.addColorStop(1, pal.high);
    ctx.strokeStyle = strokeGrad;
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Breakpoint handles: visual-only fixed origin at (0, 0) + A, D, and (if S > 0%) S & R
    const nodes = [
      { x: pad, y: h - pad, fixed: true },
      { x: pad + (tA / MAX_EG_SEC) * usableW, y: pad, fixed: false },
      { x: pad + (tD / MAX_EG_SEC) * usableW, y: h - pad - p.sustain * usableH, fixed: false },
    ];
    if (hasSustain) {
      nodes.push(
        { x: pad + (tS / MAX_EG_SEC) * usableW, y: h - pad - p.sustain * usableH, fixed: false },
        { x: pad + (tR / MAX_EG_SEC) * usableW, y: h - pad, fixed: false }
      );
    }
    nodes.forEach(({ x: nx, y: ny, fixed }) => {
      if (nx > w - pad + 2) return;
      const yNorm = Math.max(0, Math.min(1, (h - pad - ny) / usableH));
      ctx.fillStyle = '#07080a';
      ctx.strokeStyle = gradRgb(yNorm);
      ctx.lineWidth = fixed ? 1.8 : 2.1;
      ctx.beginPath();
      ctx.arc(nx, ny, fixed ? 3.4 : 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });

    const level = synth.isInitialized ? Math.max(0, Math.min(1, synth.getInstantLevel(id))) : 0;
    $(`${id}-readout`).textContent = level.toFixed(2);

    // Live EG Playhead Glow (rests at S-R corner during Sustain; stops at tD when Sustain = 0%)
    let playSec = null;
    if (synth.isInitialized) {
      if (synth.isGateOpen) {
        const elapsed = (nowMs - synth.gateOnPerfTime) / 1000;
        if (elapsed <= tD) {
          playSec = elapsed;
        } else if (hasSustain) {
          playSec = tS;
        }
      } else if (hasSustain && synth.gateOffPerfTime > synth.gateOnPerfTime) {
        const relElapsed = (nowMs - synth.gateOffPerfTime) / 1000;
        if (relElapsed < p.release) {
          playSec = tS + relElapsed;
        }
      }
    }

    if (playSec !== null) {
      const clampedSec = Math.min(tFinish, Math.max(0, playSec));
      const curveVal = evalEgAtSec(p, clampedSec);
      const playX = Math.min(w - pad, pad + (clampedSec / MAX_EG_SEC) * usableW);
      const playY = h - pad - curveVal * usableH;

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, playX, h);
      ctx.clip();

      traceCurve();
      ctx.lineTo(playX, h - pad);
      ctx.lineTo(pad, h - pad);
      ctx.closePath();
      const activeFill = ctx.createLinearGradient(0, h - pad, 0, pad);
      activeFill.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
      activeFill.addColorStop(1, pal.fillHigh);
      ctx.fillStyle = activeFill;
      ctx.fill();

      traceCurve();
      ctx.shadowColor = pal.wire;
      ctx.shadowBlur = 12;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.restore();

      const dotColor = gradRgb(curveVal);
      ctx.save();
      ctx.shadowColor = dotColor;
      ctx.shadowBlur = 0;
      const aura = ctx.createRadialGradient(playX, playY, 1, playX, playY, 16);
      aura.addColorStop(0, gradRgb(curveVal, 0.95));
      aura.addColorStop(1, gradRgb(curveVal, 0));
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(playX, playY, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    return level;
  }

  // LFO Serum-style Shape + Phase Dot Display (2-color Y-gradient + Internal Glow)
  function drawLFOView(canvasId, id, nowSec) {
    const canvas = $(canvasId);
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    drawDisplayGrid(ctx, w, h);

    const p = synth.params[id];
    const pad = 8;
    const pal = MOD_PALETTES[id];

    // LFO Shape stays full-scale regardless of Depth; Unipolar shifts to [0, +1] upper half
    const valToY = (rawVal) => {
      const mapped = p.unipolar ? (rawVal + 1) * 0.5 : rawVal;
      return h / 2 - mapped * (h / 2 - pad);
    };

    const traceLfo = () => {
      ctx.beginPath();
      for (let x = 0; x <= w; x++) {
        const phase = x / w;
        const y = valToY(evalWaveShape(p.type, phase));
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    };

    // 2-color gradient scale (blue at 0/-1, orange at +1), matching ADSR style
    const gradBottomY = p.unipolar ? h / 2 : h - pad;
    traceLfo();
    ctx.save();
    ctx.lineTo(w, h / 2);
    ctx.lineTo(0, h / 2);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, gradBottomY, 0, pad);
    grad.addColorStop(0, pal.fillLow);
    grad.addColorStop(0.5, 'rgba(190, 120, 255, 0.22)');
    grad.addColorStop(1, pal.fillHigh);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    const strokeGrad = ctx.createLinearGradient(0, gradBottomY, 0, pad);
    strokeGrad.addColorStop(0, pal.low);
    strokeGrad.addColorStop(0.5, '#be78ff');
    strokeGrad.addColorStop(1, pal.high);
    ctx.strokeStyle = strokeGrad;
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Continuous wrapped phase (smooth on rate changes & seamless across 1-cycle boundary)
    if (!drawLFOView._state) drawLFOView._state = {};
    const st = drawLFOView._state[id] || (drawLFOView._state[id] = { phase: 0, lastSec: nowSec });
    const dt = Math.max(0, Math.min(0.1, nowSec - st.lastSec));
    st.lastSec = nowSec;
    st.phase = (st.phase + dt * p.rate) % 1;
    const curPhase = st.phase;
    const dotX = curPhase * w;
    const dotY = valToY(evalWaveShape(p.type, curPhase));

    // Seamless periodic comet-tail glow that wraps smoothly across x = w -> x = 0
    const trailSpan = 0.42;
    const trailSegs = 28;
    ctx.save();
    ctx.lineCap = 'round';
    for (let s = 0; s < trailSegs; s++) {
      const f0 = s / trailSegs;       // 0 = tail end, 1 = head
      const f1 = (s + 1) / trailSegs;
      const ph0 = (curPhase - trailSpan * (1 - f0) + 1) % 1;
      const ph1 = (curPhase - trailSpan * (1 - f1) + 1) % 1;
      // Skip the wrap seam jump segment between x≈w and x≈0
      if (ph1 < ph0) continue;
      const x0 = ph0 * w;
      const x1 = ph1 * w;
      const v0 = evalWaveShape(p.type, ph0);
      const v1 = evalWaveShape(p.type, ph1);
      const y0 = valToY(v0);
      const y1 = valToY(v1);
      const m1 = p.unipolar ? (v1 + 1) * 0.5 : v1;
      const tCol = p.unipolar ? m1 : (m1 + 1) / 2;
      const alpha = Math.pow(f1, 1.8) * 0.85;

      ctx.strokeStyle = gradRgb(tCol, alpha);
      ctx.lineWidth = 2.0 + f1 * 2.2;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();

      // Bright core highlight near the head
      if (f1 > 0.55) {
        const coreAlpha = Math.pow((f1 - 0.55) / 0.45, 1.6) * 0.72;
        ctx.strokeStyle = `rgba(255, 255, 255, ${coreAlpha.toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
    }
    ctx.restore();

    // Soft radial aura that also wraps across left/right edges cleanly
    const dotRaw = evalWaveShape(p.type, curPhase);
    const dotMapped = p.unipolar ? (dotRaw + 1) * 0.5 : dotRaw;
    const dotT = p.unipolar ? dotMapped : (dotMapped + 1) / 2;
    const drawAuraAt = (cx, cy) => {
      const aura = ctx.createRadialGradient(cx, cy, 1, cx, cy, 15);
      aura.addColorStop(0, gradRgb(dotT, 0.92));
      aura.addColorStop(0.45, gradRgb(dotT, 0.35));
      aura.addColorStop(1, gradRgb(dotT, 0));
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(cx, cy, 15, 0, Math.PI * 2);
      ctx.fill();
    };
    drawAuraAt(dotX, dotY);
    if (dotX < 16) drawAuraAt(dotX + w, valToY(evalWaveShape(p.type, 1)));
    else if (dotX > w - 16) drawAuraAt(dotX - w, valToY(evalWaveShape(p.type, 0)));

    const level = synth.isInitialized ? synth.getInstantLevel(id) : 0;
    return Math.abs(level);
  }

  // =========================================================================
  // 2. INTERMEDIATE STAGE REAL-TIME OUTPUT WAVEFORM MONITORS
  // =========================================================================

  const audioBuf = new Float32Array(4096);
  const freqByteBuf = new Uint8Array(2048);
  const audioEnvHistory = { vco: [], vcf: [], vca: [] };
  const modHistories = { eg1: [], eg2: [], lfo1: [], lfo2: [] };

  function drawFinalSpectrum() {
    const canvas = $('canvas-vca-spectrum');
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;

    ctx.fillStyle = '#06070a';
    ctx.fillRect(0, 0, w, h);

    // Log frequency gridlines (20Hz-20kHz: minor 50/200/500/2k/5k, major 100/1k/10k)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    [50, 200, 500, 2000, 5000].forEach((hz) => {
      const gx = (Math.log(hz / 20) / Math.log(20000 / 20)) * w;
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
    });
    ctx.stroke();

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.beginPath();
    [100, 1000, 10000].forEach((hz) => {
      const gx = (Math.log(hz / 20) / Math.log(20000 / 20)) * w;
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
    });
    ctx.stroke();

    ctx.save();
    ctx.font = '8.5px JetBrains Mono, monospace';
    ctx.fillStyle = 'rgba(148, 172, 214, 0.45)';
    [
      [50, '50'],
      [100, '100'],
      [500, '500'],
      [1000, '1k'],
      [5000, '5k'],
      [10000, '10k'],
    ].forEach(([hz, lbl]) => {
      const gx = (Math.log(hz / 20) / Math.log(20000 / 20)) * w;
      ctx.fillText(lbl, Math.min(w - 18, gx + 2), 9);
    });
    ctx.restore();

    if (!synth.isInitialized || !synth.vcaAnalyser) return;
    synth.vcaAnalyser.getByteFrequencyData(freqByteBuf);

    const sampleRate = synth.ctx ? synth.ctx.sampleRate : 48000;
    const nyquist = sampleRate / 2;
    const binCount = freqByteBuf.length;

    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      const u0 = Math.max(0, (x - 0.5) / (w - 1));
      const u1 = Math.min(1, (x + 0.5) / (w - 1));
      const hz0 = 20 * Math.pow(20000 / 20, u0);
      const hz1 = 20 * Math.pow(20000 / 20, u1);
      const b0 = (hz0 / nyquist) * binCount;
      const b1 = (hz1 / nyquist) * binCount;
      let val = 0;
      if (b1 - b0 <= 1) {
        const bm = Math.min(binCount - 1, Math.max(0, (b0 + b1) * 0.5));
        const lo = Math.floor(bm);
        const hi = Math.min(binCount - 1, lo + 1);
        const frac = bm - lo;
        val = freqByteBuf[lo] * (1 - frac) + freqByteBuf[hi] * frac;
      } else {
        const i0 = Math.max(0, Math.floor(b0));
        const i1 = Math.min(binCount - 1, Math.ceil(b1));
        for (let b = i0; b <= i1; b++) {
          if (freqByteBuf[b] > val) val = freqByteBuf[b];
        }
      }
      const norm = val / 255;
      const y = h - 3 - norm * (h - 8);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }

    ctx.save();
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(76, 201, 240, 0.44)');
    grad.addColorStop(1, 'rgba(76, 201, 240, 0.04)');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = '#4cc9f0';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }

  function drawDynamicScopeGrid(ctx, w, h, windowMs, isBipolar) {
    ctx.fillStyle = '#07080a';
    ctx.fillRect(0, 0, w, h);

    // Horizontal divisions
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (isBipolar) {
      ctx.moveTo(0, h * 0.25);
      ctx.lineTo(w, h * 0.25);
      ctx.moveTo(0, h * 0.75);
      ctx.lineTo(w, h * 0.75);
    } else {
      ctx.moveTo(0, h * 0.5);
      ctx.lineTo(w, h * 0.5);
    }
    ctx.stroke();

    // Stronger zero / baseline
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
    ctx.beginPath();
    ctx.moveTo(0, isBipolar ? h * 0.5 : h - 4);
    ctx.lineTo(w, isBipolar ? h * 0.5 : h - 4);
    ctx.stroke();

    // Dynamic vertical time-division gridlines scaled to windowMs
    const steps = [0.5, 1, 2, 5, 10, 25, 50, 100, 250, 500, 1000];
    let stepMs = steps[steps.length - 1];
    for (const s of steps) {
      const count = windowMs / s;
      if (count >= 2.5 && count <= 7.5) {
        stepMs = s;
        break;
      }
    }

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.beginPath();
    for (let t = stepMs; t < windowMs; t += stepMs) {
      const gx = (t / windowMs) * w;
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
    }
    ctx.stroke();
  }

  function drawStageAudioScope(canvasId, stage, color, nowMs) {
    const canvas = $(canvasId);
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const windowMs = scopeTimeMs[stage];
    drawDynamicScopeGrid(ctx, w, h, windowMs, true);

    const isVcfBypassed = stage === 'vcf' && synth.params.vcf.bypass;
    const hasData = !isVcfBypassed && synth.getAnalyserData(stage, audioBuf);
    if (!hasData) {
      audioStageAmps[stage] = 0;
      if (isVcfBypassed) audioEnvHistory[stage].length = 0;
      ctx.strokeStyle = isVcfBypassed ? 'rgba(148, 163, 184, 0.18)' : 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();
      return;
    }

    // Measure live stage RMS amplitude with smooth attack/release envelope (prevents flickering)
    let sumSq = 0;
    const rmsLen = 512;
    const rmsStart = Math.max(0, audioBuf.length - rmsLen);
    for (let i = rmsStart; i < audioBuf.length; i++) {
      const s = audioBuf[i];
      sumSq += s * s;
    }
    const rawAmp = Math.min(1, Math.sqrt(sumSq / rmsLen) * 1.9);
    const prevAmp = audioStageAmps[stage] || 0;
    const coeff = rawAmp > prevAmp ? 0.45 : 0.12;
    audioStageAmps[stage] = prevAmp + (rawAmp - prevAmp) * coeff;

    // Record 8 fine sub-buckets (~2ms each) from the latest 800 samples for high-density non-hollow envelopes
    const buckets = 8;
    const bucketSamples = 100;
    const baseIdx = Math.max(0, audioBuf.length - buckets * bucketSamples);
    const envHist = audioEnvHistory[stage];
    const lastTime = envHist.length > 0 ? envHist[envHist.length - 1].time : nowMs - 16;
    const dt = Math.max(1, Math.min(32, nowMs - lastTime));
    for (let b = 0; b < buckets; b++) {
      let minV = 1;
      let maxV = -1;
      const s0 = baseIdx + b * bucketSamples;
      for (let i = s0; i < s0 + bucketSamples; i++) {
        const s = audioBuf[i];
        if (s < minV) minV = s;
        if (s > maxV) maxV = s;
      }
      const bTime = nowMs - dt + ((b + 1) / buckets) * dt;
      envHist.push({ time: bTime, min: minV, max: maxV });
    }
    while (envHist.length > 0 && nowMs - envHist[0].time > 3100) {
      envHist.shift();
    }

    if (windowMs <= 55) {
      const sampleRate = synth.ctx ? synth.ctx.sampleRate : 48000;
      const sliceLen = Math.max(32, Math.min(2880, Math.round((windowMs / 1000) * sampleRate)));
      // Search near the most recent tail of audioBuf for lowest visual latency
      const searchEnd = audioBuf.length - sliceLen;
      const searchStart = Math.max(1, searchEnd - 1200);

      let peak = 0;
      for (let i = searchStart; i < searchEnd; i++) {
        const a = Math.abs(audioBuf[i]);
        if (a > peak) peak = a;
      }

      let startIdx = searchEnd;
      if (peak > 0.005) {
        const armThresh = -peak * 0.25;
        let armed = false;
        for (let i = searchStart; i < searchEnd; i++) {
          if (audioBuf[i] < armThresh) armed = true;
          if (armed && audioBuf[i - 1] < 0 && audioBuf[i] >= 0) {
            startIdx = i;
            break;
          }
        }
      }

      ctx.strokeStyle = color;
      ctx.lineWidth = sliceLen <= 1200 ? 2 : 1.3;
      ctx.beginPath();
      for (let x = 0; x < w; x++) {
        const idx = startIdx + Math.floor((x / w) * sliceLen);
        const sample = Math.max(-1.15, Math.min(1.15, audioBuf[idx] || 0));
        const y = h / 2 - sample * (h * 0.38);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    } else {
      // Long timebase (56ms ~ 3000ms): high-density filled waveform envelope (non-hollow!)
      const tStart = nowMs - windowMs;
      const pts = [];
      for (let i = 0; i < envHist.length; i++) {
        const pt = envHist[i];
        if (pt.time < tStart) continue;
        const cMax = Math.max(-1.08, Math.min(1.08, pt.max));
        const cMin = Math.max(-1.08, Math.min(1.08, pt.min));
        pts.push({
          x: ((pt.time - tStart) / windowMs) * w,
          yTop: h / 2 - cMax * (h * 0.40),
          yBot: h / 2 - cMin * (h * 0.40),
        });
      }
      if (pts.length > 1) {
        // 1. Filled waveform body so the inside of the envelope is never empty
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].yTop);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].yTop);
        for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(pts[i].x, pts[i].yBot);
        ctx.closePath();
        ctx.save();
        ctx.globalAlpha = 0.42;
        ctx.fillStyle = color;
        ctx.fill();
        ctx.restore();

        // 2. Fine vertical harmonic texture lines + crisp outer envelope contours
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].yTop);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].yTop);
        ctx.moveTo(pts[0].x, pts[0].yBot);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].yBot);
        ctx.stroke();
      }
    }
  }

  function drawModOutScope(canvasId, id, isBipolar, nowMs) {
    const canvas = $(canvasId);
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const windowMs = scopeTimeMs[id];
    drawDynamicScopeGrid(ctx, w, h, windowMs, isBipolar);

    const rawLevel = synth.isInitialized ? synth.getInstantLevel(id) : 0;
    const level = rawLevel * synth.params[id].amount;
    const hist = modHistories[id];
    hist.push({ time: nowMs, val: level });
    while (hist.length > 0 && nowMs - hist[0].time > 3100) {
      hist.shift();
    }

    const pal = MOD_PALETTES[id];
    // 2-color semantic gradient (#0077ff -> #be78ff -> #ff4d00) matching wire & ADSR colors;
    // Bipolar LFO flips when Depth < 0 (+ becomes blue, - becomes orange)
    const isNeg = synth.params[id].amount < 0;
    const yGrad = ctx.createLinearGradient(0, h - 2, 0, 2);
    if (id.startsWith('lfo') && !synth.params[id].unipolar) {
      yGrad.addColorStop(0, isNeg ? pal.high : pal.low);
      yGrad.addColorStop(0.5, '#be78ff');
      yGrad.addColorStop(1, isNeg ? pal.low : pal.high);
    } else {
      yGrad.addColorStop(0, pal.high);
      yGrad.addColorStop(0.25, '#be78ff');
      yGrad.addColorStop(0.5, pal.low);
      yGrad.addColorStop(0.75, '#be78ff');
      yGrad.addColorStop(1, pal.high);
    }

    const tStart = nowMs - windowMs;
    const ampHalf = h / 2 - 2;
    ctx.strokeStyle = yGrad;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < hist.length; i++) {
      const pt = hist[i];
      if (pt.time < tStart) continue;
      const x = ((pt.time - tStart) / windowMs) * w;
      const clamped = Math.max(-1, Math.min(1, pt.val));
      const y = isBipolar
        ? h / 2 - clamped * ampHalf
        : h - 2 - Math.max(0, clamped) * (h - 4);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }

  function updateSliderModRanges() {
    const mods = MOD_IDS;

    const renderRange = (target, baseNorm, minNorm, maxNorm, liveNorm) => {
      const rangeEl = $(`${target}-mod-range`);
      const glowEl = $(`${target}-mod-glow`);
      const active = mods.filter(
        (id) => synth.params[id].target === target && Math.abs(synth.params[id].amount) > 0
      );
      if (active.length === 0) {
        rangeEl.classList.remove('active');
        glowEl.classList.remove('active');
        return;
      }
      const primaryId = active[0];
      const pal = MOD_PALETTES[primaryId];
      const primaryAmt = synth.params[primaryId].amount;
      const lo = Math.max(0, Math.min(1, Math.min(minNorm, maxNorm)));
      const hi = Math.max(0, Math.min(1, Math.max(minNorm, maxNorm)));
      const span = hi - lo;
      if (span < 0.002) {
        rangeEl.classList.remove('active');
        glowEl.classList.remove('active');
        return;
      }

      // Directional contrasting 2-color gradient (+: to right, -: to left)
      const bgGrad = primaryAmt >= 0
        ? `linear-gradient(to right, ${pal.low}, ${pal.high})`
        : `linear-gradient(to left, ${pal.low}, ${pal.high})`;

      rangeEl.style.left = `calc(2.5px + (100% - 5px) * ${lo})`;
      rangeEl.style.width = `calc((100% - 5px) * ${span})`;
      rangeEl.style.background = bgGrad;
      rangeEl.classList.add('active');

      // Moving glowing point/dot at current liveNorm (blue below base, orange above base)
      const clampedLive = Math.max(0, Math.min(1, liveNorm));
      const clampedBase = Math.max(0, Math.min(1, baseNorm));
      if (Math.abs(clampedLive - clampedBase) > 0.002 || synth.isGateOpen || primaryId.startsWith('lfo')) {
        const dotColorT = clampedLive >= clampedBase
          ? 0.5 + Math.min(0.5, (clampedLive - clampedBase) * 1.5)
          : 0.5 - Math.min(0.5, (clampedBase - clampedLive) * 1.5);
        glowEl.style.left = `calc(2.5px + (100% - 5px) * ${clampedLive})`;
        glowEl.style.background = '#ffffff';
        glowEl.style.border = `2px solid ${gradRgb(dotColorT, 1)}`;
        glowEl.style.boxShadow = `0 0 8px ${gradRgb(dotColorT, 0.95)}`;
        glowEl.classList.add('active');
      } else {
        glowEl.classList.remove('active');
      }
    };

    const renderLinearTarget = (target, minVal, maxVal, baseVal, modSpan) => {
      const range = maxVal - minVal;
      const baseNorm = (baseVal - minVal) / range;
      let negDelta = 0;
      let posDelta = 0;
      let liveDelta = 0;
      mods.forEach((id) => {
        if (synth.params[id].target === target && Math.abs(synth.params[id].amount) > 0) {
          const amt = synth.params[id].amount;
          const raw = synth.isInitialized ? synth.getInstantLevel(id) : 0;
          if (id.startsWith('eg') || synth.params[id].unipolar) {
            if (amt >= 0) posDelta += amt * modSpan;
            else negDelta += amt * modSpan;
          } else {
            posDelta += Math.abs(amt) * modSpan;
            negDelta -= Math.abs(amt) * modSpan;
          }
          liveDelta += raw * amt * modSpan;
        }
      });
      renderRange(
        target,
        baseNorm,
        (baseVal + negDelta - minVal) / range,
        (baseVal + posDelta - minVal) / range,
        (baseVal + liveDelta - minVal) / range
      );
    };

    // 1. VCO All 6 Sliders
    renderLinearTarget('vco-octave', -3, 3, synth.params.vco.octave, 2);
    renderLinearTarget('vco-crs', -24, 24, synth.params.vco.crs, 24);
    renderLinearTarget('vco-finetune', -100, 100, synth.params.vco.finetune, 100);
    renderLinearTarget('vco-unison', 1, 7, synth.params.vco.unison, 6);
    renderLinearTarget('vco-detune', 0, 100, synth.params.vco.detune, 100);
    renderLinearTarget('vco-blend', 0, 100, synth.params.vco.blend, 100);

    // 2. VCF Cutoff (Octave/Cents scaled: EG ±4800c, LFO ±2400c) & Resonance
    {
      const baseFreq = synth.params.vcf.frequency;
      const baseNorm = freqToNorm(baseFreq);
      let negCents = 0;
      let posCents = 0;
      let liveCents = 0;
      mods.forEach((id) => {
        const tgt = synth.params[id].target;
        if ((tgt === 'vcf-freq' || tgt === 'vcf') && Math.abs(synth.params[id].amount) > 0) {
          const amt = synth.params[id].amount;
          const raw = synth.isInitialized ? synth.getInstantLevel(id) : 0;
          if (id.startsWith('eg')) {
            if (amt >= 0) posCents += amt * 4800;
            else negCents += amt * 4800;
            liveCents += raw * amt * 4800;
          } else if (synth.params[id].unipolar) {
            if (amt >= 0) posCents += amt * 2400;
            else negCents += amt * 2400;
            liveCents += raw * amt * 2400;
          } else {
            posCents += Math.abs(amt) * 2400;
            negCents -= Math.abs(amt) * 2400;
            liveCents += raw * amt * 2400;
          }
        }
      });
      const minNorm = freqToNorm(Math.max(20, Math.min(20000, baseFreq * Math.pow(2, negCents / 1200))));
      const maxNorm = freqToNorm(Math.max(20, Math.min(20000, baseFreq * Math.pow(2, posCents / 1200))));
      const liveNorm = freqToNorm(Math.max(20, Math.min(20000, baseFreq * Math.pow(2, liveCents / 1200))));
      renderRange('vcf-freq', baseNorm, minNorm, maxNorm, liveNorm);
    }
    renderLinearTarget('vcf-q', 0.5, 18, synth.params.vcf.Q, 10);

    // 3. VCA Level (Base Level + Additive Modulators clamped to [0, 1])
    {
      const baseNorm = synth.params.vca.level;
      let negDelta = 0;
      let posDelta = 0;
      let liveDelta = 0;
      mods.forEach((id) => {
        const tgt = synth.params[id].target;
        if ((tgt === 'vca-level' || tgt === 'vca') && Math.abs(synth.params[id].amount) > 0) {
          const amt = synth.params[id].amount;
          const raw = synth.isInitialized ? synth.getInstantLevel(id) : 0;
          if (id.startsWith('eg')) {
            if (amt >= 0) posDelta += amt;
            else negDelta += amt;
            liveDelta += raw * amt;
          } else if (synth.params[id].unipolar) {
            if (amt >= 0) posDelta += amt * 0.5;
            else negDelta += amt * 0.5;
            liveDelta += raw * amt * 0.5;
          } else {
            posDelta += Math.abs(amt) * 0.5;
            negDelta -= Math.abs(amt) * 0.5;
            liveDelta += raw * amt * 0.5;
          }
        }
      });
      renderRange('vca-level', baseNorm, baseNorm + negDelta, baseNorm + posDelta, baseNorm + liveDelta);
    }
  }

  function renderLoop(ts) {
    const nowSec = ts * 0.001;

    // Serum-style internal displays
    drawVCOView(nowSec);
    drawVCFView();
    drawVCAView();
    const eg1Lvl = drawEGView('canvas-eg1-view', 'eg1', ts);
    const eg2Lvl = drawEGView('canvas-eg2-view', 'eg2', ts);
    const lfo1Lvl = drawLFOView('canvas-lfo1-view', 'lfo1', nowSec);
    const lfo2Lvl = drawLFOView('canvas-lfo2-view', 'lfo2', nowSec);

    // Intermediate stage real-time output monitors (unified cyan matching OSCILLATOR)
    drawStageAudioScope('canvas-vco-out', 'vco', '#4cc9f0', ts);
    drawStageAudioScope('canvas-vcf-out', 'vcf', '#4cc9f0', ts);
    drawStageAudioScope('canvas-vca-out', 'vca', '#4cc9f0', ts);
    drawFinalSpectrum();

    drawModOutScope('canvas-eg1-out', 'eg1', true, ts);
    drawModOutScope('canvas-eg2-out', 'eg2', true, ts);
    drawModOutScope('canvas-lfo1-out', 'lfo1', true, ts);
    drawModOutScope('canvas-lfo2-out', 'lfo2', true, ts);

    synth.tickUnisonModulation();
    synth.tickDynamicHeadroom();

    const levels = { eg1: eg1Lvl, eg2: eg2Lvl, lfo1: lfo1Lvl, lfo2: lfo2Lvl };
    updateSliderModRanges(levels);

    // Traveling amplitude color wave along modulation wires & arrows + modulator double-swing doors
    MOD_IDS.forEach((id) => {
      const raw = synth.isInitialized ? synth.getInstantLevel(id) : 0;
      const amt = synth.params[id].amount;
      const signed = Math.max(-1, Math.min(1, raw * amt));
      const waveColor = id.startsWith('eg') ? egToWaveColor(raw, amt) : ampToWaveColor(signed);
      const hist = wireColorHist[id];
      hist.push({ time: ts, color: waveColor });
      while (hist.length > 0 && ts - hist[0].time > 550) {
        hist.shift();
      }
      // Only open modulator double-swing gate when routed to an active target
      const isRouted = synth.params[id].target !== 'none';
      let gateLevel = 0;
      if (isRouted) {
        if (id.startsWith('lfo')) {
          const absAmt = Math.abs(amt);
          if (absAmt < 0.005) {
            gateLevel = 0;
          } else if (synth.params[id].unipolar) {
            gateLevel = amt >= 0 ? Math.max(0, signed) : Math.max(0, signed + absAmt);
          } else {
            gateLevel = Math.max(0, (signed + absAmt) * 0.5);
          }
        } else {
          gateLevel = Math.abs(signed);
        }
      }
      updateGateDoor(`${id}-out`, gateLevel);
    });

    Object.entries(wireElements).forEach(([id, wire]) => {
      wire.flowPath.style.opacity = '1';
      wire.bgPath.style.opacity = '0.52';
      const hist = wireColorHist[id];
      if (!hist || hist.length === 0 || !wire.stops) return;
      const n = wire.stops.length;
      let tipColor = '#424956';
      for (let i = 0; i < n; i++) {
        const sampleTime = ts - (i / (n - 1)) * 480;
        let chosen = hist[0].color;
        for (let k = hist.length - 1; k >= 0; k--) {
          if (hist[k].time <= sampleTime) {
            chosen = hist[k].color;
            break;
          }
        }
        wire.stops[i].setAttribute('stop-color', chosen);
        if (i === n - 1) tipColor = chosen;
      }
      if (wire.markerPath) {
        wire.markerPath.setAttribute('fill', tipColor);
      }
    });

    // Traveling amplitude color wave along top audio signal wires & arrows (gray when silent)
    ['vco', 'vcf', 'vca'].forEach((st) => {
      const hist = audioColorHist[st];
      hist.push({ time: ts, color: audioToWaveColor(audioStageAmps[st] || 0) });
      while (hist.length > 0 && ts - hist[0].time > 650) {
        hist.shift();
      }
    });

    // Update all audio double-swing I/O gate doors based on live stage levels (static border-matching color)
    const vcoAmp = audioStageAmps.vco || 0;
    const vcfAmp = audioStageAmps.vcf || 0;
    const vcaAmp = audioStageAmps.vca || 0;
    const vcfBypass = Boolean(synth.params.vcf.bypass);
    updateGateDoor('vco-audio-out', vcoAmp);
    updateGateDoor('vcf-audio-in', vcfBypass ? 0 : vcoAmp);
    updateGateDoor('vcf-audio-out', vcfBypass ? 0 : vcfAmp);
    updateGateDoor('vca-audio-in', vcfBypass ? vcoAmp : vcfAmp);
    updateGateDoor('vca-audio-out', vcaAmp);

    audioWireElements.forEach((wire) => {
      wire.flowPath.style.opacity = '1';
      wire.bgPath.style.opacity = '0.52';
      const hist = audioColorHist[wire.stage];
      if (!hist || hist.length === 0 || !wire.stops) return;
      const n = wire.stops.length;
      let tipColor = '#424956';
      for (let i = 0; i < n; i++) {
        const sampleTime = ts - (i / (n - 1)) * 380;
        let chosen = hist[0].color;
        for (let k = hist.length - 1; k >= 0; k--) {
          if (hist[k].time <= sampleTime) {
            chosen = hist[k].color;
            break;
          }
        }
        wire.stops[i].setAttribute('stop-color', chosen);
        if (i === n - 1) tipColor = chosen;
      }
      if (wire.markerPath) {
        wire.markerPath.setAttribute('fill', tipColor);
      }
    });

    requestAnimationFrame(renderLoop);
  }

  // --- Boot ---
  buildKeyboard();
  applyPreset('init');
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(drawModWires);
  }
  requestAnimationFrame(renderLoop);
});
