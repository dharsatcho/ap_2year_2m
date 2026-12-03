"use strict";

window.addEventListener("DOMContentLoaded", () => {
  const $ = (selector) => document.querySelector(selector);
  const startButton = $("#startButton");
  const status = $("#audioStatus");
  const vuBars = $("#vuBars");

  const tracks = {
    bass: { active: false, value: 0, slider: $("#bassSlider"), toggle: $("#bassToggle"), channel: null },
    snare: { active: false, value: 0, slider: $("#snareSlider"), toggle: $("#snareToggle"), channel: null },
    kick: { active: false, value: 0, slider: $("#kickSlider"), toggle: $("#kickToggle"), channel: null },
    hatc: { active: false, value: 0, slider: $("#hatcSlider"), toggle: $("#hatcToggle"), channel: null },
    hato: { active: false, value: 0, slider: $("#hatoSlider"), toggle: $("#hatoToggle"), channel: null },
  };

  const melodies = {
    one: { active: false, value: 0, channel: null, part: null, toggle: $("#melodyOneToggle"), knob: $("#melodyOneVolume") },
    two: { active: false, value: 0, channel: null, part: null, toggle: $("#melodyTwoToggle"), knob: $("#melodyTwoVolume") },
  };

  const effectToggles = {
    vibrato: { button: $("#vibratoToggle"), enabled: true, effect: null },
    chorus: { button: $("#chorusToggle"), enabled: true, effect: null },
  };

  let audioReady = false;
  let initializing = false;
  let playing = false;
  let meterTimer = 0;
  let masterMeter = null;
  let transportParts = [];
  let audioNodes = [];
  let effectVoices = {};
  let master = null;

  const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
  const volumeToDb = (value, floor = -42, ceiling = -5) => floor + (ceiling - floor) * clamp(value);
  const announce = (message) => { status.textContent = message; };

  function buildVuMeter() {
    const fragment = document.createDocumentFragment();
    for (let columnIndex = 0; columnIndex < 10; columnIndex += 1) {
      const column = document.createElement("div");
      column.className = "vu-column";
      column.dataset.column = String(columnIndex);
      for (let segmentIndex = 0; segmentIndex < 10; segmentIndex += 1) {
        const segment = document.createElement("span");
        segment.className = "vu-segment";
        column.append(segment);
      }
      fragment.append(column);
    }
    vuBars.append(fragment);
  }

  function syncTrack(track) {
    track.slider.value = String(track.value);
    track.slider.disabled = !track.active;
    track.toggle.setAttribute("aria-pressed", String(track.active));
    track.toggle.classList.toggle("is-active", track.active);
    if (track.channel) {
      track.channel.volume.rampTo(volumeToDb(track.value), 0.045);
      track.channel.mute = !track.active || track.value <= 0.001;
    }
  }

  function syncMelody(melody) {
    melody.toggle.setAttribute("aria-pressed", String(melody.active));
    melody.toggle.classList.toggle("is-active", melody.active);
    if (melody.channel) {
      melody.channel.volume.rampTo(volumeToDb(melody.value, -36, -4), 0.06);
      melody.channel.mute = !melody.active || melody.value <= 0.001;
    }
  }

  function syncEffectToggle(effectState) {
    effectState.button.setAttribute("aria-pressed", String(effectState.enabled));
    effectState.button.classList.toggle("is-active", effectState.enabled);
    if (effectState.effect) {
      effectState.effect.wet.rampTo(effectState.enabled ? 0.36 : 0, 0.08);
    }
  }

  function setTrackEnabled(track) {
    track.active = !track.active;
    if (!track.active) track.value = 0;
    syncTrack(track);
  }

  function makeChannel(initialVolume = -12, destination = master) {
    const channel = new Tone.Channel({ volume: initialVolume });
    channel.connect(destination);
    audioNodes.push(channel);
    return channel;
  }

  function makePart(callback, events, loopEnd = "8m") {
    const part = new Tone.Part(callback, events);
    part.loop = true;
    part.loopEnd = loopEnd;
    part.start(0);
    transportParts.push(part);
    return part;
  }

  function addNode(node) {
    audioNodes.push(node);
    return node;
  }

  function buildRhythmAndBass(snareRoom) {
    const kickSynth = addNode(new Tone.MembraneSynth({
      pitchDecay: 0.045,
      octaves: 6,
      oscillator: { type: "sine" },
      envelope: { attack: 0.001, decay: 0.34, sustain: 0.01, release: 0.8 },
    }));
    tracks.kick.channel = makeChannel(-10);
    kickSynth.connect(tracks.kick.channel);

    const snareSynth = addNode(new Tone.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.001, decay: 0.13, sustain: 0, release: 0.015 },
    }));
    const snareFilter = addNode(new Tone.Filter({ type: "highpass", frequency: 1450, rolloff: -12 }));
    const snareGate = addNode(new Tone.Gate(-38, 0.025));
    tracks.snare.channel = makeChannel(-15);
    snareSynth.chain(snareFilter, snareRoom, snareGate, tracks.snare.channel);

    const closedHat = addNode(new Tone.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.001, decay: 0.045, sustain: 0, release: 0.01 },
    }));
    const closedHatFilter = addNode(new Tone.Filter({ type: "highpass", frequency: 7200, rolloff: -12 }));
    tracks.hatc.channel = makeChannel(-19);
    closedHat.chain(closedHatFilter, tracks.hatc.channel);

    const openHat = addNode(new Tone.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.001, decay: 0.28, sustain: 0, release: 0.06 },
    }));
    const openHatFilter = addNode(new Tone.Filter({ type: "highpass", frequency: 6500, rolloff: -12 }));
    tracks.hato.channel = makeChannel(-19);
    openHat.chain(openHatFilter, tracks.hato.channel);

    const bassSynth = addNode(new Tone.MonoSynth({
      oscillator: { type: "sawtooth" },
      filter: { type: "lowpass", Q: 2, rolloff: -24 },
      envelope: { attack: 0.008, decay: 0.22, sustain: 0.45, release: 0.22 },
      filterEnvelope: {
        attack: 0.005,
        decay: 0.18,
        sustain: 0.22,
        release: 0.2,
        baseFrequency: 90,
        octaves: 2.8,
      },
    }));
    const bassFilter = addNode(new Tone.Filter({ type: "lowpass", frequency: 900, rolloff: -12 }));
    const bassDrive = addNode(new Tone.Distortion({ distortion: 0.13, wet: 0.28 }));
    tracks.bass.channel = makeChannel(-14);
    bassSynth.chain(bassFilter, bassDrive, tracks.bass.channel);

    const eighthTime = (bar, step) => `${bar}:${Math.floor(step / 2)}:${step % 2 === 0 ? 0 : 2}`;
    const kickPattern = [
      [0, 4], [0, 4, 7], [0, 3, 4], [0, 4, 6],
      [0, 2, 4, 7], [0, 4, 5], [0, 3, 4], [0, 4, 6, 7],
    ];
    const snareGhosts = { 1: [7], 3: [5], 5: [7], 7: [5] };
    const kickEvents = [];
    const snareEvents = [];
    const closedHatEvents = [];
    const openHatEvents = [];
    for (let bar = 0; bar < 8; bar += 1) {
      kickPattern[bar].forEach((step, index) => {
        kickEvents.push({ time: eighthTime(bar, step), velocity: index === 0 ? 1 : 0.72 - (index - 1) * 0.08 });
      });
      [2, 6].forEach((step, index) => {
        snareEvents.push({ time: eighthTime(bar, step), velocity: index === 0 ? 0.86 : 0.94 });
      });
      (snareGhosts[bar] || []).forEach((step) => {
        snareEvents.push({ time: eighthTime(bar, step), velocity: 0.34 });
      });
      [1, 3, 5, 7].forEach((step, index) => {
        closedHatEvents.push({ time: eighthTime(bar, step), velocity: [0.62, 0.4, 0.54, 0.38][index] });
      });
      if ([0, 2, 5, 7].includes(bar)) openHatEvents.push({ time: eighthTime(bar, 7), velocity: 0.58 });
      if ([1, 4, 6].includes(bar)) openHatEvents.push({ time: eighthTime(bar, 3), velocity: 0.46 });
    }

    // Eight-bar A-minor route: Am(add9) / G6 / Fmaj7 / Dm9 / Cmaj7 / Em7 / Dm7 / Gsus4(add9).
    const roots = ["A1", "G1", "F1", "D1", "C2", "E1", "D1", "G1"];
    const bassEvents = [];
    roots.forEach((root, bar) => {
      const octave = root.replace(/\d$/, (number) => String(Number(number) + 1));
      for (let step = 0; step < 8; step += 1) {
        bassEvents.push({
          time: eighthTime(bar, step),
          note: step % 2 === 0 ? root : octave,
          duration: "8n",
          velocity: step % 2 === 0 ? 0.9 : 0.63,
        });
      }
    });

    makePart((time, step) => kickSynth.triggerAttackRelease("C1", "8n", time, step.velocity), kickEvents);
    makePart((time, step) => snareSynth.triggerAttackRelease("16n", time, step.velocity), snareEvents);
    makePart((time, step) => closedHat.triggerAttackRelease("32n", time, step.velocity), closedHatEvents, "8m");
    makePart((time, step) => openHat.triggerAttackRelease("8n", time, step.velocity), openHatEvents, "8m");
    makePart((time, step) => bassSynth.triggerAttackRelease(step.note, step.duration, time, step.velocity), bassEvents);

    Object.values(tracks).forEach(syncTrack);
  }

  function buildMelodies(room) {
    const melodyOneSynth = addNode(new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: "sawtooth" },
      envelope: { attack: 0.075, decay: 0.34, sustain: 0.56, release: 0.9 },
      volume: -4,
    }));
    const melodyOneFilter = addNode(new Tone.Filter({ type: "lowpass", frequency: 3100, rolloff: -24, Q: 0.8 }));
    const leadChorus = addNode(new Tone.Chorus({ frequency: 0.62, delayTime: 4.8, depth: 0.82, wet: 0.5 }).start());
    const vibrato = addNode(new Tone.Vibrato({ frequency: 4.6, depth: 0.12, wet: 0.32 }));
    const melodyOneDelay = addNode(new Tone.PingPongDelay({ delayTime: "8n", feedback: 0.28, wet: 0.28 }));
    melodies.one.channel = makeChannel(-16, room);
    melodyOneSynth.chain(melodyOneFilter, leadChorus, vibrato, melodyOneDelay, melodies.one.channel);
    effectToggles.vibrato.effect = vibrato;

    const melodyTwoSynth = addNode(new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: "square" },
      envelope: { attack: 0.004, decay: 0.07, sustain: 0.16, release: 0.08 },
      volume: -8,
    }));
    const melodyTwoFilter = addNode(new Tone.Filter({ type: "lowpass", frequency: 4700, rolloff: -12, Q: 0.7 }));
    const chorus = addNode(new Tone.Chorus({ frequency: 1.1, delayTime: 2.8, depth: 0.42, wet: 0.24 }).start());
    melodies.two.channel = makeChannel(-19, room);
    melodyTwoSynth.chain(melodyTwoFilter, chorus, melodies.two.channel);
    effectToggles.chorus.effect = chorus;

    const melodyOneEvents = [
      { time: "0:0:0", note: "A4", duration: "2n", velocity: 0.84 },
      { time: "0:2:0", note: "E5", duration: "2n", velocity: 0.8 },
      { time: "1:0:0", note: "D5", duration: "2n", velocity: 0.82 },
      { time: "1:2:0", note: "B4", duration: "2n", velocity: 0.76 },
      { time: "2:0:0", note: "A4", duration: "2n", velocity: 0.8 },
      { time: "2:2:0", note: "F4", duration: "2n", velocity: 0.76 },
      { time: "3:0:0", note: "F4", duration: "2n", velocity: 0.82 },
      { time: "3:2:0", note: "C5", duration: "2n", velocity: 0.78 },
      { time: "4:0:0", note: "G4", duration: "2n", velocity: 0.8 },
      { time: "4:2:0", note: "E5", duration: "2n", velocity: 0.84 },
      { time: "5:0:0", note: "B4", duration: "2n", velocity: 0.82 },
      { time: "5:2:0", note: "G4", duration: "2n", velocity: 0.76 },
      { time: "6:0:0", note: "F4", duration: "2n", velocity: 0.8 },
      { time: "6:2:0", note: "D5", duration: "2n", velocity: 0.78 },
      { time: "7:0:0", note: "D5", duration: "2n", velocity: 0.82 },
      { time: "7:2:0", note: "C5", duration: "2n", velocity: 0.78 },
    ];
    const arpChords = [
      ["A3", "C4", "E4", "G4", "B4"],
      ["G3", "B3", "D4", "E4", "A4"],
      ["F3", "A3", "C4", "E4"],
      ["D3", "F3", "A3", "C4", "E4"],
      ["C3", "E3", "G3", "B3", "D4"],
      ["E3", "G3", "B3", "D4"],
      ["D3", "F3", "A3", "C4"],
      ["G3", "C4", "D4", "A4"],
    ];
    const arpContour = [0, 1, 2, 3, 4, 3, 2, 1, 0, 2, 4, 3, 1, 2, 3, 4];
    const melodyTwoEvents = [];
    arpChords.forEach((chord, bar) => {
      for (let step = 0; step < 16; step += 1) {
        const beat = Math.floor(step / 4);
        const sixteenth = step % 4;
        melodyTwoEvents.push({
          time: `${bar}:${beat}:${sixteenth}`,
          note: chord[arpContour[step] % chord.length],
          duration: "16n",
          velocity: step % 4 === 0 ? 0.72 : 0.48,
        });
      }
    });

    melodies.one.part = makePart((time, step) => melodyOneSynth.triggerAttackRelease(step.note, step.duration, time, step.velocity), melodyOneEvents);
    melodies.two.part = makePart((time, step) => melodyTwoSynth.triggerAttackRelease(step.note, step.duration, time, step.velocity), melodyTwoEvents);
    syncMelody(melodies.one);
    syncMelody(melodies.two);
    syncEffectToggle(effectToggles.vibrato);
    syncEffectToggle(effectToggles.chorus);
  }

  function buildSoundEffects(fxChannel) {
    const laser = addNode(new Tone.Synth({
      oscillator: { type: "sawtooth" },
      envelope: { attack: 0.001, decay: 0.18, sustain: 0, release: 0.08 },
    }));
    const laserFilter = addNode(new Tone.Filter({ type: "lowpass", frequency: 3600, rolloff: -24 }));
    const laserDelay = addNode(new Tone.FeedbackDelay({ delayTime: "16n", feedback: 0.28, wet: 0.28 }));
    laser.chain(laserFilter, laserDelay, fxChannel);

    const sweep = addNode(new Tone.NoiseSynth({
      noise: { type: "pink" },
      envelope: { attack: 0.15, decay: 0.45, sustain: 0.42, release: 0.18 },
    }));
    const sweepFilter = addNode(new Tone.Filter({ type: "bandpass", frequency: 300, Q: 0.8, rolloff: -24 }));
    sweep.chain(sweepFilter, fxChannel);

    const scratch = addNode(new Tone.Synth({
      oscillator: { type: "sawtooth" },
      envelope: { attack: 0.001, decay: 0.09, sustain: 0, release: 0.02 },
      volume: 2,
    }));
    const scratchFilter = addNode(new Tone.Filter({ type: "bandpass", frequency: 1800, Q: 1.15, rolloff: -12 }));
    scratch.chain(scratchFilter, fxChannel);

    effectVoices = { laser, sweep, sweepFilter, scratch, scratchFilter };
  }

  async function initializeAudio() {
    if (!window.Tone) throw new Error("Tone.js did not load. Check the network connection and reload the page.");
    await Tone.start();

    master = addNode(new Tone.Gain(0.78));
    masterMeter = addNode(new Tone.Meter({ normalRange: false, smoothing: 0.78 }));
    master.chain(masterMeter, Tone.Destination);

    const room = addNode(new Tone.Reverb({ decay: 2.8, wet: 0.28 }));
    const snareRoom = addNode(new Tone.Reverb({ decay: 1.45, wet: 0.76 }));
    await Promise.all([room.generate(), snareRoom.generate()]);
    room.connect(master);

    const fxChannel = makeChannel(-4);

    Tone.Transport.bpm.value = 85;
    Tone.Transport.timeSignature = [4, 4];
    Tone.Transport.loop = true;
    Tone.Transport.loopStart = 0;
    Tone.Transport.loopEnd = "8m";

    buildRhythmAndBass(snareRoom);
    buildMelodies(room);
    buildSoundEffects(fxChannel);

    audioReady = true;
    Tone.Transport.start();
    playing = true;
    syncTransportButton();
    startMeterUpdates();
    announce("Audio is running at 85 beats per minute. Use the labels to add or remove loops.");
  }

  function syncTransportButton() {
    startButton.classList.toggle("is-playing", playing);
    const label = !audioReady
      ? "Start audio and begin the transport"
      : playing
        ? "Pause the transport"
        : "Resume the transport";
    startButton.setAttribute("aria-label", label);
    startButton.setAttribute("aria-busy", String(initializing));
  }

  async function handleStart() {
    if (initializing) return;
    if (!audioReady) {
      initializing = true;
      startButton.disabled = true;
      syncTransportButton();
      announce("Starting the synthesizer…");
      try {
        await initializeAudio();
      } catch (error) {
        console.error(error);
        announce(`Audio could not start: ${error.message}`);
      } finally {
        initializing = false;
        startButton.disabled = false;
        syncTransportButton();
      }
      return;
    }

    if (playing) {
      Tone.Transport.pause();
      playing = false;
      announce("Transport paused. Press Start to resume.");
    } else {
      Tone.Transport.start();
      playing = true;
      announce("Transport resumed.");
    }
    syncTransportButton();
  }

  function updateMeter() {
    if (!masterMeter) return;
    const reading = masterMeter.getValue();
    const values = Array.isArray(reading) || ArrayBuffer.isView(reading) ? Array.from(reading) : [reading];
    const db = Math.max(...values.map((value) => Number(value)).filter(Number.isFinite), -Infinity);
    const level = Number.isFinite(db) ? clamp((db + 58) / 58) : 0;
    const columns = vuBars.children;
    const now = performance.now() / 1000;

    Array.from(columns).forEach((column, index) => {
      const variation = 0.38 + 0.62 * Math.abs(Math.sin(now * (2.1 + index * 0.13) + index * 1.17));
      const litCount = Math.round(level * variation * column.children.length);
      Array.from(column.children).forEach((segment, segmentIndex) => {
        segment.classList.toggle("is-lit", segmentIndex < litCount);
      });
    });
  }

  function startMeterUpdates() {
    if (meterTimer) window.clearInterval(meterTimer);
    meterTimer = window.setInterval(updateMeter, 48);
  }

  function fireEffect(name, button) {
    if (!audioReady) {
      announce("Press Start before playing sounds.");
      return;
    }

    const now = Tone.now();
    switch (name) {
      case "laser": {
        const voice = effectVoices.laser;
        voice.frequency.cancelScheduledValues(now);
        voice.frequency.setValueAtTime(1320, now);
        voice.frequency.exponentialRampToValueAtTime(145, now + 0.22);
        voice.triggerAttackRelease("C6", "8n", now, 0.78);
        break;
      }
      case "sweep": {
        const voice = effectVoices.sweep;
        const filter = effectVoices.sweepFilter;
        filter.frequency.cancelScheduledValues(now);
        filter.frequency.setValueAtTime(260, now);
        filter.frequency.exponentialRampToValueAtTime(9200, now + 1.25);
        voice.triggerAttackRelease("2n", now, 0.62);
        break;
      }
      case "scratch": {
        const filter = effectVoices.scratchFilter;
        const voice = effectVoices.scratch;
        const notes = ["C7", "G6", "D7", "A6"];
        const cutoffs = [3400, 700, 2900, 560];
        filter.frequency.cancelScheduledValues(now);
        [0, 0.09, 0.18, 0.27].forEach((offset, index) => {
          const at = now + offset;
          filter.frequency.setValueAtTime(cutoffs[index], at);
          filter.frequency.exponentialRampToValueAtTime(Math.max(320, cutoffs[index] * 0.42), at + 0.07);
          voice.triggerAttackRelease(notes[index], "16n", at, 0.98);
        });
        break;
      }
      default:
        return;
    }

    if (button) {
      button.classList.remove("is-fired");
      void button.offsetWidth;
      button.classList.add("is-fired");
      window.setTimeout(() => button.classList.remove("is-fired"), 240);
    }
  }

  function connectTrack(track, key) {
    track.toggle.addEventListener("click", () => {
      setTrackEnabled(track);
      announce(`${key.toUpperCase()} ${track.active ? "on" : "off"}.`);
    });
    track.slider.addEventListener("input", () => {
      track.value = Number(track.slider.value);
      syncTrack(track);
    });
  }

  Object.entries(tracks).forEach(([key, track]) => connectTrack(track, key));

  $("#startButton").addEventListener("click", handleStart);

  $("#melodyOneToggle").addEventListener("click", () => {
    melodies.one.active = !melodies.one.active;
    syncMelody(melodies.one);
    announce(`Melody 1 ${melodies.one.active ? "on" : "off"}.`);
  });

  $("#melodyTwoToggle").addEventListener("click", () => {
    melodies.two.active = !melodies.two.active;
    syncMelody(melodies.two);
    announce(`Melody 2 ${melodies.two.active ? "on" : "off"}.`);
  });

  $("#vibratoToggle").addEventListener("click", () => {
    effectToggles.vibrato.enabled = !effectToggles.vibrato.enabled;
    syncEffectToggle(effectToggles.vibrato);
  });

  $("#chorusToggle").addEventListener("click", () => {
    effectToggles.chorus.enabled = !effectToggles.chorus.enabled;
    syncEffectToggle(effectToggles.chorus);
  });

  document.querySelectorAll(".pad-button").forEach((button) => {
    button.addEventListener("click", () => fireEffect(button.dataset.effect, button));
  });

  function setMelodyVolume(melody, value) {
    melody.value = clamp(value);
    const angle = -135 + melody.value * 270;
    melody.knob.style.setProperty("--rotation", `${angle}deg`);
    melody.knob.setAttribute("aria-valuenow", String(Math.round(melody.value * 100)));
    syncMelody(melody);
  }

  function bindKnob(melody) {
    const knob = melody.knob;
    knob.style.setProperty("--rotation", `${-135 + melody.value * 270}deg`);
    let dragStartX = 0;
    let dragStartValue = melody.value;
    let dragging = false;

    knob.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      dragging = true;
      dragStartX = event.clientX;
      dragStartValue = melody.value;
      knob.setPointerCapture(event.pointerId);
    });
    knob.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      const width = Math.max(1, knob.getBoundingClientRect().width);
      setMelodyVolume(melody, dragStartValue + ((event.clientX - dragStartX) / width) * 1.55);
    });
    const stopDrag = () => { dragging = false; };
    knob.addEventListener("pointerup", stopDrag);
    knob.addEventListener("pointercancel", stopDrag);
    knob.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      if (event.key === "Home") setMelodyVolume(melody, 0);
      else if (event.key === "End") setMelodyVolume(melody, 1);
      else setMelodyVolume(melody, melody.value + (["ArrowRight", "ArrowUp"].includes(event.key) ? 0.04 : -0.04));
    });
  }

  bindKnob(melodies.one);
  bindKnob(melodies.two);
  buildVuMeter();

  function cleanup() {
    if (meterTimer) window.clearInterval(meterTimer);
    if (window.Tone && audioReady) {
      Tone.Transport.stop();
      Tone.Transport.cancel(0);
    }
    transportParts.slice().reverse().forEach((part) => {
      try { part.dispose(); } catch (_) { /* A node may already be disposed by the browser. */ }
    });
    audioNodes.slice().reverse().forEach((node) => {
      try { node.dispose(); } catch (_) { /* A node may already be disposed by the browser. */ }
    });
    transportParts = [];
    audioNodes = [];
    if (window.Tone && audioReady) {
      try { void Tone.getContext().close(); } catch (_) { /* The page is closing. */ }
    }
  }

  window.addEventListener("pagehide", cleanup, { once: true });
  Object.values(tracks).forEach(syncTrack);
});
