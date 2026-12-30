"use strict";

window.addEventListener("DOMContentLoaded", () => {
  const $ = (selector) => document.querySelector(selector);
  const ui = {
    drive: $("#drive"), play: $("#playButton"), playLabel: $("#playLabel"),
    statusLive: $("#audioStatus"), playError: $("#playError"),
    tempo: $("#tempoReadout"),
    bass: $("#bassValue"), melody: $("#melodyValue"),
  };
  const state = { bpm: 85, running: false, initialized: false, busy: false, gear: 1, position: 0, rhythm: 0, windows: 100, scent: 0 };
  const tracks = {
    lead: { label: "Мелодия", gain: -14, pan: -.26, octave: 4, level: 100 },
    arp: { label: "Арпеджио", gain: -20, pan: .30, octave: 3, level: 100 },
    bass: { label: "Басс", gain: -17, pan: 0, octave: 1, level: 100 },
    kick: { label: "Бочка", gain: -14, pan: 0, level: 100 },
    snare: { label: "Снейр", gain: -19, pan: -.13, level: 100 },
    hat: { label: "Хэт", gain: -24, pan: .23, level: 100 },
  };
  const pitched = (key) => tracks[key].octave !== undefined;
  const perLane = (note, offset) => note.replace(/\d$/, digit => Number(digit) + offset);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const parts = [];
  const nodes = [];
  let masterBus;
  let cabinFilter;
  let leadReverb;
  let leadWindow;
  let arpWindow;
  let bassMeter;
  let melodyMeter;
  let meterTimer = 0;
  let visualBar = 0;
  let visualStep = -1;
  let steerView = 0;
  let visualTransportBar = 0;
  const add = (node) => { nodes.push(node); return node; };

  for (const track of Object.values(tracks)) {
    track.clip = { length: 1, enabled: false, original: false, notes: Array(64).fill(null) };
  }

  // The route is the score. Each bar supplies harmony and a written lead phrase.
  const harmony = {
    Am: ["A1", "A3", "C4", "E4", "B4"],
    F: ["F1", "F3", "A3", "C4", "E4"],
    Dm: ["D2", "D3", "F3", "A3", "C4"],
    Em: ["E2", "E3", "G3", "B3", "D4"],
    C: ["C2", "C3", "E3", "G3", "B3"],
    G: ["G1", "G3", "B3", "D4", "E4"],
    E: ["E2", "E3", "G#3", "B3", "D4"],
  };

  const route = [
    {
      name: "Выезд",
      bars: [
        ["Am", [[2, "E5", "4n."], [10, "C5", "8n"], [14, "B4", "8n"]]],
        ["Em", [[0, "G4", "4n"], [7, "B4", "8n"], [12, "D5", "4n"]]],
        ["F", [[2, "E5", "4n."], [10, "C5", "8n"], [14, "A4", "8n"]]],
        ["Dm", [[0, "F4", "4n"], [6, "A4", "8n"], [10, "C5", "4n"]]],
      ],
    },
    {
      name: "Разгон",
      bars: [
        ["Am", [[0, "E5", "4n"], [6, "G5", "8n"], [10, "A5", "4n"]]],
        ["G", [[0, "G5", "8n"], [4, "D5", "4n"], [12, "B4", "4n"]]],
        ["Dm", [[2, "F5", "4n"], [8, "E5", "8n"], [12, "D5", "4n"]]],
        ["F", [[0, "C5", "4n."], [9, "A4", "8n"], [12, "E5", "4n"]]],
        ["C", [[0, "G5", "4n"], [6, "E5", "8n"], [10, "B5", "4n"]]],
        ["Em", [[0, "G5", "4n"], [6, "B4", "8n"], [10, "D5", "4n"]]],
        ["F", [[2, "A5", "4n"], [8, "G5", "8n"], [12, "E5", "4n"]]],
        ["E", [[0, "D5", "4n"], [8, "B4", "8n"], [12, "G#4", "4n"]]],
      ],
    },
    {
      name: "Ночная трасса",
      bars: [
        ["Am", [[0, "A4", "8n"], [3, "C5", "8n"], [6, "E5", "4n"], [12, "A5", "4n"]]],
        ["C", [[0, "G5", "4n."], [8, "E5", "8n"], [12, "B4", "4n"]]],
        ["G", [[2, "D5", "8n"], [5, "G5", "4n"], [12, "B5", "4n"]]],
        ["F", [[0, "A5", "4n"], [6, "E5", "4n"], [12, "C5", "4n"]]],
        ["Dm", [[0, "D5", "8n"], [3, "F5", "8n"], [6, "A5", "4n"], [12, "C6", "4n"]]],
        ["Am", [[0, "B5", "8n"], [4, "A5", "4n."], [12, "E5", "4n"]]],
        ["F", [[2, "C5", "8n"], [6, "E5", "8n"], [10, "A5", "4n."]]],
        ["E", [[0, "G#5", "4n"], [6, "B5", "8n"], [10, "E5", "4n"]]],
      ],
    },
    {
      name: "Возвращение",
      bars: [
        ["Dm", [[0, "F5", "2n"], [10, "C5", "4n"]]],
        ["F", [[2, "A4", "4n."], [10, "C5", "4n"]]],
        ["Em", [[0, "B4", "2n"], [12, "G4", "4n"]]],
        ["Am", [[0, "A4", "2n."], [14, "C5", "8n"]]],
      ],
    },
  ];

  const score = route.flatMap((section, segment) =>
    section.bars.map(([chord, phrase], index) => ({
      chord, phrase, segment, transition: index === section.bars.length - 1,
    }))
  );
  const eventTime = (bar, step) => `${bar}:${Math.floor(step / 4)}:${step % 4}`;

  const leadVoicings = {
    Am: [["A3", "C4", "E4", "B4"], ["A5", "C6", "E5", "B5"]],
    F:  [["F3", "A3", "C4", "E4"], ["F5", "A5", "C6", "E5"]],
    Dm: [["D4", "F4", "A4", "C5"], ["D5", "F5", "A5", "C6"]],
    Em: [["E4", "G4", "B4", "D5"], ["E5", "G5", "B5", "D6"]],
    C:  [["C4", "E4", "G4", "B4"], ["C5", "E5", "G5", "B5"]],
    G:  [["G3", "B3", "D4", "E4"], ["G5", "B5", "D5", "E5"]],
    E:  [["E4", "G#4", "B4", "D5"], ["E5", "G#5", "B5", "D6"]],
  };

  // Each pair gives the outer lanes their own note order, attacks and rests.
  const outerPhrases = [
    [
      [[0, 0, "4n."], [8, 2, "8n"], [12, 1, "4n"]],
      [[0, 1, "8n"], [3, 0, "8n"], [6, 3, "4n"], [12, 2, "4n"]],
    ],
    [
      [[0, 2, "4n"], [5, 1, "8n"], [8, 0, "4n"], [14, 2, "8n"]],
      [[0, 2, "8n"], [2, 0, "8n"], [4, 1, "4n"], [10, 3, "8n"], [13, 1, "8n"]],
    ],
    [
      [[0, 0, "4n"], [4, 3, "8n"], [7, 2, "8n"], [10, 1, "4n"], [14, 0, "8n"]],
      [[0, 3, "4n"], [4, 1, "8n"], [6, 2, "8n"], [9, 0, "8n"], [12, 1, "4n"]],
    ],
    [
      [[0, 1, "2n"], [8, 0, "4n."]],
      [[0, 2, "4n."], [7, 3, "8n"], [10, 0, "4n"]],
    ],
  ];

  function currentLane() {
    if (state.position < -.28) return 0;
    if (state.position > .28) return 2;
    return 1;
  }

  function indexPhrase(phrase, velocity) {
    return new Map(phrase.map(([step, note, duration]) => [step, { note, duration, velocity }]));
  }

  function makeLeadPhrases(chord, phrase, segment) {
    const [left, right] = outerPhrases[segment].map((pattern, side) =>
      pattern.map(([step, degree, duration]) => [step, leadVoicings[chord][side][degree], duration])
    );
    const accent = segment === 2 ? .82 : .72;
    return [indexPhrase(left, accent + .03), indexPhrase(phrase, accent), indexPhrase(right, accent - .01)];
  }

  function makePart(callback, events) {
    const part = new Tone.Part(callback, events);
    part.loop = true;
    part.loopEnd = `${score.length}m`;
    part.start(0);
    parts.push(part);
    return part;
  }

  const scorePhrases = score.map(({ chord, phrase, segment }) => makeLeadPhrases(chord, phrase, segment));
  const savedPhrases = new Map();
  const clipStorage = "neon-drive.clips.v3";
  const pitchClasses = ["A", "A#", "B", "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A"];
  const noteNames = ["Ля", "Ля♯", "Си", "До", "До♯", "Ре", "Ре♯", "Ми", "Фа", "Фа♯", "Соль", "Соль♯", "Ля ↑"];
  const gearNames = ["Вверх", "Вниз", "Зигзаг"];
  const rhythmNames = ["Редкий", "Синкопы", "Ритм маршрута", "Ровный", "Двойной"];
  const baseDrums = [
    { kick: [0, 8], snare: [12], hat: [6, 14] },
    { kick: [0, 6, 8, 14], snare: [4, 12], hat: [2, 6, 10, 14] },
    { kick: [0, 4, 8, 12], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
    { kick: [0], snare: [12], hat: [6, 14] },
  ];
  const drumsByStalk = {
    "-2": { kick: [0, 8], snare: [12], hat: [2, 10] },
    "-1": { kick: [0, 3, 10, 14], snare: [4, 11], hat: [1, 6, 9, 15] },
    "1": { kick: [0, 4, 8, 12], snare: [4, 12], hat: [2, 6, 10, 14] },
    "2": { kick: [0, 4, 7, 8, 12, 14], snare: [4, 12, 15], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
  };
  const bassPatterns = [[0, 8], [0, 2, 6, 8, 10, 14], [0, 2, 4, 6, 8, 10, 12, 14], [0, 10]];
  const arpContours = [[0, 1, 2, 3], [3, 2, 1, 0], [0, 2, 1, 3, 1, 2, 3, 0]];

  function wheelNote(key, degree) {
    return pitchClasses[degree] + (tracks[key].octave + (degree >= 3 ? 1 : 0));
  }

  try {
    const savedBars = JSON.parse(localStorage.getItem("neon-drive.melody.v1") || "{}");
    for (const [bar, notes] of Object.entries(savedBars)) {
      if (!score[Number(bar)] || !Array.isArray(notes)) continue;
      const phrase = notes.flatMap((note, step) => /^[A-G]#?\d$/.test(note) ? [[step, note, "16n"]] : []);
      savedPhrases.set(Number(bar), [-1, 0, 1].map(offset =>
        indexPhrase(phrase.map(([step, note, duration]) => [step, perLane(note, offset), duration]), .76)
      ));
    }
    const clips = JSON.parse(localStorage.getItem(clipStorage) || "{}");
    for (const [key, track] of Object.entries(tracks)) {
      const clip = clips[key];
      if (!clip || ![1, 2, 4].includes(clip.length) || !Array.isArray(clip.notes)) continue;
      track.clip.length = clip.length;
      track.clip.enabled = clip.enabled === true;
      track.clip.original = !track.clip.enabled && clip.original === true;
      track.clip.notes = Array.from({ length: 64 }, (_, step) => {
        const value = clip.notes[step];
        return Number.isInteger(value) && value >= 1 && value <= (pitched(key) ? pitchClasses.length : 3) ? value : null;
      });
    }
  } catch {
    // Composing still works if browser storage is unavailable.
  }

  function storeClips() {
    try {
      localStorage.setItem(clipStorage, JSON.stringify(Object.fromEntries(
        Object.entries(tracks).map(([key, track]) => [key, track.clip])
      )));
    } catch { }
  }

  function leadPhrase(bar, lane) {
    const saved = tracks.lead.clip.original ? null : savedPhrases.get(bar);
    return (saved || scorePhrases[bar])[lane];
  }

  function songStep(key, bar, step) {
    const { chord, segment, transition } = score[bar];
    const [root, ...voicing] = harmony[chord];
    const lane = currentLane();
    if (key === "lead") return leadPhrase(bar, lane).get(step);
    if (key === "arp") {
      const spacing = [4, 2, 1][state.gear - 1];
      if ((step + (segment === 1 ? 2 : 0)) % spacing !== 0) return;
      if ((segment === 0 || segment === 3) && step % 8 >= 6) return;
      const contour = arpContours[state.gear - 1];
      const index = (contour[Math.floor(step / spacing) % contour.length] + segment + lane + 3) % 4;
      return { note: voicing[index], duration: "32n", velocity: step % 4 ? .48 : .7 };
    }
    if (key === "bass") {
      if (!bassPatterns[segment].includes(step)) return;
      return { note: step % 4 && segment !== 3 ? perLane(root, 1) : root,
        duration: segment === 0 || segment === 3 ? "4n" : "16n", velocity: step % 4 ? .58 : .87 };
    }
    const rhythm = drumsByStalk[state.rhythm] || baseDrums[segment];
    const fill = key === "snare" && state.rhythm === 0 && transition && segment < 3 && step >= 14;
    if (!rhythm[key].includes(step) && !fill) return;
    const velocity = { kick: step % 4 ? .58 : .9, snare: fill ? .42 : .78, hat: step % 4 ? .45 : .28 };
    return { velocity: velocity[key] };
  }

  function editedNote(key, value) {
    if (!value) return;
    if (!pitched(key)) return { velocity: [.0, .35, .63, .93][value] };
    const register = key === "lead" ? currentLane() - 1 : 0;
    return { note: perLane(wheelNote(key, value - 1), register), duration: "16n", velocity: .79 };
  }

  function sequenceStep(key, bar, step, transportBar = bar) {
    const track = tracks[key];
    if (track.clip.enabled) return editedNote(key, track.clip.notes[(transportBar % track.clip.length) * 16 + step]);
    return songStep(key, bar, step);
  }

  function applyTrackLevel(key) {
    const track = tracks[key];
    if (!track.channel) return;
    track.channel.mute = Boolean(track.muted) || track.level === 0;
    track.channel.volume.rampTo(track.gain + 20 * Math.log10(Math.max(.001, track.level / 100)), .06);
  }

  function applyPan() {
    if (!tracks.lead.channel) return;
    tracks.lead.channel.pan.rampTo(-.26 + state.position * .24, .12);
    tracks.arp.channel.pan.rampTo(.30 + state.position * .22, .12);
  }

  function connectTrack(key, createVoice, ...effects) {
    const track = tracks[key];
    track.createVoice = createVoice;
    track.voice = add(createVoice());
    track.channel = add(new Tone.Channel({ volume: track.gain, pan: track.pan }));
    track.input = effects[0] || track.channel;
    track.voice.chain(...effects, track.channel, masterBus);
    applyTrackLevel(key);
  }

  function triggerTrackVoice(key, voice, event, time) {
    if (pitched(key)) voice.triggerAttackRelease(event.note, event.duration, time, event.velocity);
    else if (key === "kick") voice.triggerAttackRelease("C1", "16n", time, event.velocity);
    else voice.triggerAttackRelease(key === "hat" ? "32n" : "16n", time, event.velocity);
  }

  function buildInstruments() {
    masterBus = add(new Tone.Gain(.74));
    cabinFilter = add(new Tone.Filter({ type: "lowpass", frequency: 16500, rolloff: -12 }));
    masterBus.chain(cabinFilter, Tone.Destination);
    bassMeter = add(new Tone.Meter({ smoothing: .83 }));
    melodyMeter = add(new Tone.Meter({ smoothing: .83 }));

    leadReverb = add(new Tone.Reverb({ decay: 2.4, wet: .22 }));
    leadWindow = add(new Tone.Gain(1));
    arpWindow = add(new Tone.Gain(1));
    connectTrack("lead", () => new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: "sawtooth" },
      envelope: { attack: .038, decay: .24, sustain: .46, release: .52 },
    }),
      add(new Tone.Filter({ type: "lowpass", frequency: 2850, rolloff: -24 })),
      add(new Tone.Chorus({ frequency: .65, delayTime: 4.7, depth: .75, wet: .32 }).start()),
      add(new Tone.PingPongDelay({ delayTime: "8n", feedback: .22, wet: .18 })),
      leadReverb, leadWindow
    );

    connectTrack("arp", () => new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: "square" },
      envelope: { attack: .004, decay: .08, sustain: .15, release: .08 },
    }),
      add(new Tone.Filter({ type: "lowpass", frequency: 4000, rolloff: -12 })),
      add(new Tone.Chorus({ frequency: 1.15, delayTime: 3.2, depth: .38, wet: .26 }).start()),
      add(new Tone.PingPongDelay({ delayTime: "16n", feedback: .22, wet: .16 })), arpWindow
    );

    connectTrack("bass", () => new Tone.MonoSynth({
      oscillator: { type: "sawtooth" },
      envelope: { attack: .006, decay: .18, sustain: .42, release: .13 },
      filterEnvelope: { attack: .003, decay: .16, sustain: .16, release: .12, baseFrequency: 80, octaves: 2.3 },
    }), add(new Tone.Distortion({ distortion: .12, wet: .25 })));

    connectTrack("kick", () => new Tone.MembraneSynth({
      pitchDecay: .045, octaves: 6,
      envelope: { attack: .001, decay: .28, sustain: .005, release: .36 },
    }));
    connectTrack("snare", () => new Tone.NoiseSynth({
      noise: { type: "white" }, envelope: { attack: .001, decay: .14, sustain: 0, release: .02 },
    }), add(new Tone.Filter({ type: "highpass", frequency: 1350 })),
      add(new Tone.Reverb({ decay: .95, wet: .44 })));
    connectTrack("hat", () => new Tone.NoiseSynth({
      noise: { type: "white" }, envelope: { attack: .001, decay: .04, sustain: 0, release: .01 },
    }), add(new Tone.Filter({ type: "highpass", frequency: 7200 })));

    tracks.bass.channel.connect(bassMeter);
    tracks.lead.channel.connect(melodyMeter);
    tracks.arp.channel.connect(melodyMeter);
    applyPan();
    applyCabin();

    const ticks = score.flatMap((_, bar) =>
      Array.from({ length: 16 }, (_, step) => ({ time: eventTime(bar, step), bar, step }))
    );
    let playedLane = currentLane();
    makePart((time, { bar, step }) => {
      const lane = currentLane();
      for (const [key, track] of Object.entries(tracks)) {
        if (track.muted || track.level === 0) continue;
        let event = sequenceStep(key, bar, step);
        if (key === "lead" && lane !== playedLane && (event || step % 2 === 0)) {
          track.voice.releaseAll(time);
          playedLane = lane;
          if (!event && !track.clip.enabled) {
            const phrase = leadPhrase(bar, lane);
            const pickup = Array.from(phrase).find(([onset]) => onset > step)?.[1];
            if (pickup) event = { ...pickup, duration: "16n" };
          }
        }
        if (!event) continue;
        triggerTrackVoice(key, track.voice, event, time);
      }
    }, ticks);
  }

  async function ensureAudio() {
    if (!window.Tone) throw new Error("Не загрузилась библиотека звука.");
    await Tone.start();
    if (state.initialized) return;
    Tone.Transport.bpm.value = state.bpm;
    buildInstruments();
    state.initialized = true;
  }

  function syncPlayButtons() {
    ui.play.classList.toggle("is-playing", state.running);
    ui.play.setAttribute("aria-label", state.running ? "Пауза" : "Играть");
    ui.playLabel.textContent = state.running ? "ПАУЗА" : "ИГРАТЬ";
    $("#loopTransport").textContent = state.running ? "Пауза" : "Играть";
    ui.drive.classList.toggle("is-running", state.running);
  }

  async function toggleDrive() {
    if (state.busy) return;
    if (state.running) {
      Tone.Transport.pause();
      state.running = false;
      window.clearInterval(meterTimer);
      syncPlayButtons();
      updateTelemetry();
      return;
    }
    state.busy = true;
    ui.play.disabled = true;
    ui.playError.hidden = true;
    try {
      await ensureAudio();
      Tone.Transport.bpm.value = state.bpm;
      Tone.Transport.start();
      state.running = true;
      syncPlayButtons();
      startRoad();
      meterTimer = window.setInterval(updateTelemetry, 55);
    } catch (error) {
      console.error(error);
      ui.playError.hidden = false;
      ui.statusLive.textContent = error.message;
    } finally {
      state.busy = false;
      ui.play.disabled = false;
    }
  }

  const displayBands = Array.from(document.querySelectorAll(".equalizer"), (group) => {
    const count = group.classList.contains("equalizer--speed") ? 8 : 10;
    return Array.from({ length: count }, () => group.appendChild(document.createElement("i")));
  });

  function updateTelemetry() {
    if (state.running) {
      const bars = Tone.Transport.ticks / (Tone.Transport.PPQ * 4);
      const position = bars % score.length;
      const bar = Math.floor(position);
      const step = Math.floor((position % 1) * 16);
      $("#routeSection").textContent = route[score[bar].segment].name;
      $("#routeTrack").style.setProperty("--progress", `${position / score.length * 100}%`);
      if (bar !== visualBar || Math.floor(bars) !== visualTransportBar) {
        visualBar = bar;
        visualTransportBar = Math.floor(bars);
      }
      visualStep = step;
    } else {
      visualStep = -1;
    }
    refreshOriginalRoll();
    paintHeads();
    const levels = [[ui.bass, bassMeter], [ui.melody, melodyMeter]].map(([readout, meter]) => {
      const raw = state.running ? meter.getValue() : -Infinity;
      const db = typeof raw === "number" ? raw : Math.max(...raw);
      const percent = Math.round(clamp((db + 60) / 60, 0, 1) * 100);
      readout.textContent = `${percent}%`;
      const arc = readout === ui.bass ? $("#bassArc") : $("#melodyArc");
      arc.style.strokeDashoffset = 100 - percent;
      return percent / 100;
    });
    const beat = state.running ? Tone.Transport.ticks / Tone.Transport.PPQ : 0;
    for (const [group, bands] of displayBands.entries()) {
      const level = group === 0 ? (levels[0] + levels[1]) / 2 : levels[group - 1];
      bands.forEach((band, index) => {
        const profile = group === 0 ? 1 - Math.abs(index - 3.5) * .17 : 1 - index * .085;
        const motion = .72 + .28 * Math.sin(beat * 4 + index * 1.7 + group);
        band.style.setProperty("--band", (.08 + .9 * profile * level * motion).toFixed(3));
      });
    }
  }

  function bindDrag(control, { axis, min, max, sensitivity, read, write, keyboardStep = 1 }) {
    let drag;
    const update = (value) => write(Math.round(clamp(value, min, max)));
    const coordinate = (event) => axis === "x" ? event.clientX : -event.clientY;
    control.addEventListener("pointerdown", (event) => {
      if (drag || event.button !== 0) return;
      drag = { id: event.pointerId, origin: coordinate(event), value: read(), unit: ui.drive.clientWidth / 100 };
      control.setPointerCapture(event.pointerId);
    });
    control.addEventListener("pointermove", (event) => {
      if (drag?.id === event.pointerId) update(drag.value + (coordinate(event) - drag.origin) / (sensitivity * drag.unit));
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      control.addEventListener(type, (event) => { if (drag?.id === event.pointerId) drag = null; });
    }
    control.addEventListener("keydown", (event) => {
      const keys = { ArrowRight: keyboardStep, ArrowUp: keyboardStep, ArrowLeft: -keyboardStep, ArrowDown: -keyboardStep };
      if (event.key === "Home") update(min);
      else if (event.key === "End") update(max);
      else if (event.key in keys) update(read() + keys[event.key]);
      else return;
      event.preventDefault();
    });
  }

  const steering = $("#steeringControl");
  const stalk = $("#stalkControl");
  const shifter = $("#shifterControl");
  bindDrag(steering, { axis: "x", min: -100, max: 100, sensitivity: .055, keyboardStep: 35,
    read: () => state.position * 100,
    write: (value) => {
      state.position = value / 100;
      steering.parentElement.style.setProperty("--turn", `${value * .09}deg`);
      const label = ["Слева", "По центру", "Справа"][currentLane()];
      steering.setAttribute("aria-valuenow", value);
      steering.setAttribute("aria-valuetext", label);
      applyPan();
      refreshOriginalRoll();
      startRoad();
    },
  });
  bindDrag(stalk, { axis: "y", min: -2, max: 2, sensitivity: 1.4,
    read: () => state.rhythm,
    write: (value) => {
      state.rhythm = value;
      stalk.style.setProperty("--stalk", `${value * 8}deg`);
      const label = rhythmNames[value + 2];
      stalk.setAttribute("aria-valuenow", value);
      stalk.setAttribute("aria-valuetext", label);
      refreshOriginalRoll();
    },
  });
  // The cutout connects the three detents with horizontal and vertical segments.
  const leverGate = [
    [2.4, 0], [1.24, 0], [1.24, 2.25], [-.2, 2.25], [-.2, 4.45],
  ];
  const gearPosition = (gear) => (3 - gear) * 2;
  let leverPosition = gearPosition(state.gear);
  let leverFrame = 0;
  let leverDrag;

  function paintLever(position) {
    leverPosition = position;
    const segment = Math.min(Math.floor(position), leverGate.length - 2);
    const fraction = position - segment;
    const [x, y] = leverGate[segment];
    const [nextX, nextY] = leverGate[segment + 1];
    shifter.style.setProperty("--lever-x", `${x + (nextX - x) * fraction}cqw`);
    shifter.style.setProperty("--lever-y", `${y + (nextY - y) * fraction}cqw`);
  }

  function setGear(value) {
    state.gear = value;
    shifter.setAttribute("aria-valuenow", value);
    shifter.setAttribute("aria-valuetext", `${value} · ${gearNames[value - 1]}`);
  }

  function settleLever() {
    cancelAnimationFrame(leverFrame);
    const target = gearPosition(state.gear);
    const start = leverPosition;
    if (target === start || reducedMotion.matches) {
      paintLever(target);
      return;
    }
    const startTime = performance.now();
    const duration = Math.abs(target - start) * 86;
    function travel(time) {
      const elapsed = clamp((time - startTime) / duration, 0, 1);
      paintLever(start + (target - start) * elapsed);
      if (elapsed < 1) leverFrame = requestAnimationFrame(travel);
    }
    leverFrame = requestAnimationFrame(travel);
  }

  shifter.addEventListener("pointerdown", (event) => {
    if (leverDrag || event.button !== 0) return;
    cancelAnimationFrame(leverFrame);
    leverDrag = {
      id: event.pointerId, origin: event.clientY,
      position: leverPosition, travel: shifter.clientHeight * .42,
    };
    shifter.setPointerCapture(event.pointerId);
  });
  shifter.addEventListener("pointermove", (event) => {
    if (event.pointerId !== leverDrag?.id) return;
    const position = clamp(leverDrag.position + (event.clientY - leverDrag.origin) * 4 / leverDrag.travel, 0, 4);
    paintLever(position);
    setGear(3 - Math.round(position / 2));
    refreshOriginalRoll();
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    shifter.addEventListener(type, (event) => {
      if (event.pointerId !== leverDrag?.id) return;
      leverDrag = null;
      settleLever();
    });
  }
  shifter.addEventListener("keydown", (event) => {
    const next = {
      Home: 1, End: 3, ArrowUp: state.gear + 1, ArrowDown: state.gear - 1,
      ArrowLeft: state.gear - 1, ArrowRight: state.gear + 1,
    }[event.key];
    if (next === undefined || leverDrag) return;
    event.preventDefault();
    setGear(clamp(next, 1, 3));
    refreshOriginalRoll();
    settleLever();
  });
  setGear(state.gear);
  paintLever(leverPosition);

  function changeTempo(amount) {
    state.bpm = clamp(state.bpm + amount, 65, 132);
    ui.tempo.textContent = state.bpm;
    updateSpeedDial();
    if (state.initialized) Tone.Transport.bpm.rampTo(state.bpm, .18);
  }

  function bindHold(button, onTap, onRepeat = onTap) {
    let pointer = null;
    let delay;
    let repeat;
    button.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || pointer !== null) return;
      pointer = event.pointerId;
      button.setPointerCapture(pointer);
      button.classList.add("is-pressed");
      onTap();
      delay = window.setTimeout(() => {
        repeat = window.setInterval(onRepeat, 125);
      }, 230);
    });
    function stop(event) {
      if (event.pointerId !== pointer) return;
      pointer = null;
      button.classList.remove("is-pressed");
      window.clearTimeout(delay);
      window.clearInterval(repeat);
    }
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) button.addEventListener(type, stop);
    button.addEventListener("click", (event) => { if (event.detail === 0) onTap(); });
  }

  bindHold($("#gasPedal"), () => changeTempo(3), () => changeTempo(1));
  bindHold($("#brakePedal"), () => changeTempo(-3), () => changeTempo(-1));

  const scents = [
    { name: "Кедр", space: .22 },
    { name: "Цитрус", space: .08 },
    { name: "Дождь", space: .52 },
  ];

  function applyCabin() {
    if (!cabinFilter || !leadReverb) return;
    const openness = state.windows / 100;
    cabinFilter.frequency.rampTo(1550 * Math.pow(16500 / 1550, openness), .66);
    leadWindow.gain.rampTo(.5 + .5 * openness, .82);
    arpWindow.gain.rampTo(.06 + .94 * openness, .93);
    leadReverb.wet.rampTo(scents[state.scent].space, .34);
  }

  function moveWindow(amount) {
    state.windows = clamp(state.windows + amount, 0, 100);
    applyCabin();
  }

  bindHold($("#raiseWindow"), () => moveWindow(-25), () => moveWindow(-10));
  bindHold($("#lowerWindow"), () => moveWindow(25), () => moveWindow(10));

  const signalSounds = {};
  const signalBursts = {};
  let hornVoice;
  let hornTimer;

  function getSignalVoice(side) {
    if (signalSounds[side]) return signalSounds[side];
    const left = side === "left";
    const voice = add(new Tone.Synth({
      oscillator: { type: "triangle" },
      envelope: { attack: .008, decay: .083, sustain: 0, release: .08 },
      volume: -18,
    }));
    voice.chain(
      add(new Tone.Filter({ type: "lowpass", frequency: left ? 1600 : 2250 })),
      add(new Tone.Channel({ pan: left ? -.64 : .64 })).toDestination()
    );
    return signalSounds[side] = voice;
  }

  async function fireSignal(side, button) {
    const className = `signal-${side}-active`;
    const previous = signalBursts[side];
    if (previous) previous.timers.forEach((timer) => window.clearTimeout(timer));
    const burst = { timers: [] };
    signalBursts[side] = burst;
    const setFlash = (lit) => {
      button.classList.toggle("is-signaling", lit);
      ui.drive.classList.toggle(className, lit);
    };
    setFlash(false);

    let voice;
    try {
      if (window.Tone) {
        await Tone.start();
        if (signalBursts[side] !== burst) return;
        voice = getSignalVoice(side);
      }
    } catch (error) {
      console.error(error);
    }
    if (signalBursts[side] !== burst) return;
    const beat = 60 / state.bpm * 500;
    function pulse(index) {
      if (signalBursts[side] !== burst) return;
      setFlash(true);
      if (voice) {
        const chord = harmony[score[visualBar].chord].slice(1);
        const left = side === "left";
        const degree = (left ? [0, 1, 0] : [2, 1, 2])[index];
        const note = perLane(chord[degree], left ? 1 : 2);
        voice.triggerAttackRelease(note, .085, Tone.immediate() + .014, index === 0 ? .8 : .66);
      }
      burst.timers.push(window.setTimeout(() => setFlash(false), beat * .46));
    }
    pulse(0);
    burst.timers.push(window.setTimeout(() => pulse(1), beat), window.setTimeout(() => pulse(2), beat * 2));
  }

  for (const side of ["left", "right"]) {
    const button = $(`#${side}Signal`);
    button.addEventListener("click", () => { void fireSignal(side, button); });
  }

  const hornButton = $("#hornButton");
  hornButton.addEventListener("click", async () => {
    hornButton.classList.add("is-honking");
    window.clearTimeout(hornTimer);
    hornTimer = window.setTimeout(() => hornButton.classList.remove("is-honking"), 240);
    try {
      if (!window.Tone) return;
      await Tone.start();
      if (!hornVoice) {
        hornVoice = add(new Tone.PolySynth(Tone.Synth, {
          oscillator: { type: "fatsawtooth", count: 2, spread: 9 },
          envelope: { attack: .043, decay: .15, sustain: .26, release: .15 },
          volume: -22,
        }));
        hornVoice.chain(
          add(new Tone.Filter({ type: "lowpass", frequency: 1120, rolloff: -12 })),
          add(new Tone.Chorus({ frequency: .9, delayTime: 3.2, depth: .31, wet: .28 }).start()),
          Tone.Destination
        );
      }
      const chord = harmony[score[visualBar].chord].slice(1);
      const time = Tone.immediate() + .014;
      hornVoice.releaseAll(time);
      hornVoice.triggerAttackRelease([chord[0], chord[1], perLane(chord[2], 1)], .19, time, .72);
    } catch (error) {
      console.error(error);
    }
  });

  const wiperButton = $("#wiperButton");
  const wiperLeft = $("#wiperLeft");
  const wiperRight = $("#wiperRight");
  let wiperVoice;
  let wipeFrame = 0;
  let wiping = false;

  function runWipers(start) {
    const outward = 330;
    const duration = outward + 490;
    function frame(stamp) {
      const elapsed = clamp(stamp - start, 0, duration);
      const phase = elapsed <= outward ? elapsed / outward : 1 - (elapsed - outward) / (duration - outward);
      const sweep = (1 - Math.cos(Math.PI * phase)) / 2;
      wiperLeft.setAttribute("transform", `rotate(${-79 * sweep})`);
      wiperRight.setAttribute("transform", `rotate(${-84 * sweep})`);
      if (elapsed < duration) {
        wipeFrame = requestAnimationFrame(frame);
      } else {
        wipeFrame = 0;
        wiping = false;
        wiperButton.classList.remove("is-wiping");
        wiperButton.setAttribute("aria-busy", "false");
      }
    }
    wipeFrame = requestAnimationFrame(frame);
  }

  wiperButton.addEventListener("click", async () => {
    if (wiping) return;
    wiping = true;
    wiperButton.classList.add("is-wiping");
    wiperButton.setAttribute("aria-busy", "true");
    let audioTime;
    try {
      if (window.Tone) {
        await Tone.start();
        if (!wiperVoice) {
          wiperVoice = add(new Tone.PolySynth(Tone.Synth, {
            oscillator: { type: "triangle" },
            envelope: { attack: .004, decay: .105, sustain: 0, release: .11 },
            volume: -19,
          }));
          wiperVoice.chain(
            add(new Tone.Filter({ type: "lowpass", frequency: 4800 })),
            add(new Tone.PingPongDelay({ delayTime: .085, feedback: .21, wet: .17 })),
            Tone.Destination
          );
        }
        audioTime = Tone.immediate() + .04;
        const chord = harmony[score[visualBar].chord].slice(1);
        const run = [
          [0, 0, 1], [.058, 2, 1], [.106, 1, 2], [.162, 3, 1],
          [.223, 2, 2], [.305, 0, 2], [.406, 3, 1], [.527, 1, 1],
        ];
        for (const [offset, degree, octave] of run) {
          wiperVoice.triggerAttackRelease(perLane(chord[degree], octave), .083, audioTime + offset, .74 - offset * .42);
        }
      }
    } catch (error) {
      console.error(error);
    } finally {
      const lag = audioTime === undefined ? 0 : Math.max(0, audioTime - Tone.immediate()) * 1000;
      runWipers(performance.now() + lag);
    }
  });

  const scentTree = $("#scentTree");
  let scentPull = null;
  let scentFlash;

  function cycleScent() {
    state.scent = (state.scent + 1) % scents.length;
    const scent = scents[state.scent];
    scentTree.dataset.scent = ["cedar", "citrus", "rain"][state.scent];
    scentTree.setAttribute("aria-label", `Потянуть за ёлочку. Аромат: ${scent.name}`);
    ui.statusLive.textContent = `Аромат: ${scent.name}`;
    scentTree.classList.add("scent-changed");
    window.clearTimeout(scentFlash);
    scentFlash = window.setTimeout(() => scentTree.classList.remove("scent-changed"), 780);
    applyCabin();
  }

  scentTree.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || scentPull) return;
    scentPull = { id: event.pointerId, y: event.clientY, changed: false };
    scentTree.setPointerCapture(event.pointerId);
    scentTree.classList.add("is-pulled");
  });
  scentTree.addEventListener("pointermove", (event) => {
    if (scentPull?.id !== event.pointerId) return;
    const travel = clamp((event.clientY - scentPull.y) / (ui.drive.clientWidth / 100), 0, 9.3);
    scentTree.style.setProperty("--pull", `${travel * .74}cqw`);
    if (travel >= 6.6 && !scentPull.changed) {
      scentPull.changed = true;
      cycleScent();
    }
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    scentTree.addEventListener(type, (event) => {
      if (scentPull?.id !== event.pointerId) return;
      scentPull = null;
      scentTree.classList.remove("is-pulled");
      scentTree.style.setProperty("--pull", "0");
    });
  }
  scentTree.addEventListener("click", (event) => {
    if (event.detail === 0) cycleScent();
  });

  const svgNamespace = "http://www.w3.org/2000/svg";
  for (const bpm of [65, 75, 85, 95, 105, 115, 123, 132]) {
    const angle = (-107 + (bpm - 65) / (132 - 65) * 214) * Math.PI / 180;
    const mark = document.createElementNS(svgNamespace, "text");
    mark.setAttribute("x", 170 + Math.sin(angle) * 119);
    mark.setAttribute("y", 149 - Math.cos(angle) * 119);
    mark.textContent = bpm;
    $("#speedLabels").append(mark);
  }

  function updateSpeedDial() {
    const level = (state.bpm - 65) / (132 - 65);
    $("#speedArc").style.strokeDashoffset = 100 - level * 100;
    $(".speedometer").style.setProperty("--needle", `${-107 + level * 214}deg`);
  }

  const levelSlider = $("#partLevel");
  const muteButton = $("#mutePart");
  const looper = $("#looper");
  const loopTrack = $("#loopTrack");
  const loopLength = $("#loopLength");
  const loopBar = $("#loopBar");
  const loopRoll = $("#loopRoll");
  const loopToggle = $("#loopToggle");
  const restoreOriginalTrack = $("#restoreOriginalTrack");
  const loopAudioError = $("#loopAudioError");
  const loopEditHint = $("#loopEditHint");
  const loopOriginalHint = $("#loopOriginalHint");
  const copyLoopBar = $("#copyLoopBar");
  const clearLoopBar = $("#clearLoopBar");
  let loopBarIndex = 0;
  let followOriginalBar = true;
  let originalRollKey = "";
  let stroke = null;
  let lastHead = "";

  function accentOf(event) {
    if (!event) return 0;
    if (event.velocity < .48) return 1;
    return event.velocity < .77 ? 2 : 3;
  }

  function stepValue(key, event) {
    if (!event) return 0;
    if (!pitched(key)) return accentOf(event);
    const pitch = event.note.replace(/\d$/, "");
    const exact = pitchClasses.findIndex((_, degree) => wheelNote(key, degree) === event.note);
    const degree = exact < 0 ? pitchClasses.indexOf(pitch) : exact;
    return degree < 0 ? 1 : degree + 1;
  }

  function syncLooperMixer() {
    const track = tracks[loopTrack.value];
    levelSlider.value = track.level;
    muteButton.setAttribute("aria-pressed", String(Boolean(track.muted)));
    muteButton.textContent = track.muted ? "Звук выкл" : "Звук вкл";
  }

  for (const [key, track] of Object.entries(tracks)) {
    const option = document.createElement("option");
    option.value = key;
    option.textContent = track.label.toLocaleUpperCase("ru");
    loopTrack.append(option);
  }

  levelSlider.addEventListener("input", () => {
    tracks[loopTrack.value].level = Number(levelSlider.value);
    applyTrackLevel(loopTrack.value);
  });
  muteButton.addEventListener("click", () => {
    const key = loopTrack.value;
    tracks[key].muted = !tracks[key].muted;
    applyTrackLevel(key);
    syncLooperMixer();
  });

  function paintHeads() {
    const position = `${visualStep}:${visualTransportBar}:${loopBarIndex}:${loopTrack.value}`;
    if (position === lastHead) return;
    lastHead = position;
    if (!looper.open) return;
    const clip = tracks[loopTrack.value].clip;
    const playingBar = clip.original ? visualBar : visualTransportBar % clip.length;
    const clipStep = playingBar === loopBarIndex ? visualStep : -1;
    loopRoll.querySelectorAll("[data-loop-step]").forEach((cell) =>
      cell.classList.toggle("is-head", Number(cell.dataset.loopStep) === clipStep)
    );
  }

  function refreshOriginalRoll() {
    if (!looper.open || !tracks[loopTrack.value].clip.original) return;
    if (followOriginalBar && loopBarIndex !== visualBar) {
      loopBarIndex = visualBar;
      loopBar.value = loopBarIndex;
    }
    const key = `${loopTrack.value}:${loopBarIndex}:${currentLane()}:${state.gear}:${state.rhythm}`;
    if (key === originalRollKey) return;
    originalRollKey = key;
    refreshRollNotes();
  }

  function refreshRollNotes() {
    const key = loopTrack.value;
    const clip = tracks[key].clip;
    const originalSteps = clip.original
      ? Array.from({ length: 16 }, (_, step) => stepValue(key, songStep(key, loopBarIndex, step)))
      : null;
    loopRoll.querySelectorAll(".loop-cell").forEach((cell) => {
      const step = Number(cell.dataset.loopStep);
      const value = originalSteps ? originalSteps[step] : clip.notes[loopBarIndex * 16 + step];
      const filled = Number(cell.dataset.value) === value;
      cell.setAttribute("aria-pressed", String(filled));
      cell.disabled = clip.original && !filled;
    });
  }

  function openTrackBar() {
    const clip = tracks[loopTrack.value].clip;
    followOriginalBar = true;
    loopBarIndex = clip.original ? visualBar : visualTransportBar % clip.length;
  }

  function renderLooper() {
    const key = loopTrack.value;
    const clip = tracks[key].clip;
    syncLooperMixer();
    loopLength.value = clip.length;
    loopLength.disabled = clip.original;
    loopBar.replaceChildren(...Array.from({ length: clip.original ? score.length : clip.length }, (_, bar) => {
      const option = document.createElement("option");
      option.value = bar;
      option.textContent = bar + 1;
      return option;
    }));
    loopBar.value = loopBarIndex;
    syncLoopSource(clip);
    loopEditHint.hidden = clip.original;
    loopOriginalHint.hidden = !clip.original;
    copyLoopBar.disabled = clip.original;
    clearLoopBar.disabled = clip.original;
    originalRollKey = "";
    loopRoll.replaceChildren(document.createElement("span"));
    for (let step = 0; step < 16; step++) {
      const label = document.createElement("span");
      label.className = "loop-beat";
      label.dataset.loopStep = step;
      label.textContent = step + 1;
      loopRoll.append(label);
    }
    const names = pitched(key) ? noteNames : ["Тихо", "Средне", "Сильно"];
    for (let value = names.length; value >= 1; value--) {
      const label = document.createElement("span");
      label.className = "loop-label";
      label.textContent = names[value - 1];
      loopRoll.append(label);
      for (let step = 0; step < 16; step++) {
        const cell = document.createElement("button");
        cell.type = "button";
        cell.className = step % 4 === 0 ? "loop-cell is-beat" : "loop-cell";
        cell.classList.toggle("is-sharp", names[value - 1].includes("♯"));
        cell.dataset.loopStep = step;
        cell.dataset.value = value;
        cell.setAttribute("aria-label", `${names[value - 1]}, шаг ${step + 1}`);
        loopRoll.append(cell);
      }
    }
    refreshRollNotes();
    lastHead = "";
    paintHeads();
  }

  async function previewLoopNote(key, event) {
    try {
      if (!state.initialized || Tone.getContext().state !== "running") await ensureAudio();
      if (!looper.open) return;
      loopAudioError.hidden = true;
      const track = tracks[key];
      // The sequencer can schedule ahead, so audition notes use their own voice.
      if (!track.previewVoice) {
        track.previewVoice = add(track.createVoice());
        track.previewVoice.connect(track.input);
      }
      const time = Math.max(Tone.immediate() + .008, (track.previewTime ?? 0) + .002);
      track.previewTime = time;
      triggerTrackVoice(key, track.previewVoice, event, time);
    } catch (error) {
      console.error(error);
      loopAudioError.hidden = false;
    }
  }

  function paintLoopCell(cell, erase) {
    const key = loopTrack.value;
    const clip = tracks[key].clip;
    const value = Number(cell.dataset.value);
    const index = loopBarIndex * 16 + Number(cell.dataset.loopStep);
    if (erase && clip.notes[index] !== value) return;
    clip.notes[index] = erase ? null : value;
    refreshRollNotes();
    if (!erase) void previewLoopNote(key, editedNote(key, value));
  }

  loopRoll.addEventListener("pointerdown", (event) => {
    const cell = event.target.closest(".loop-cell");
    if (!cell || stroke || event.button !== 0 || tracks[loopTrack.value].clip.original) return;
    stroke = { id: event.pointerId, erase: cell.getAttribute("aria-pressed") === "true", cell };
    loopRoll.setPointerCapture(event.pointerId);
    paintLoopCell(cell, stroke.erase);
  });
  loopRoll.addEventListener("pointermove", (event) => {
    if (stroke?.id !== event.pointerId) return;
    const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest(".loop-cell");
    if (!cell || !loopRoll.contains(cell) || stroke.cell === cell) return;
    stroke.cell = cell;
    paintLoopCell(cell, stroke.erase);
  });
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
    loopRoll.addEventListener(event, () => {
      if (!stroke) return;
      stroke = null;
      storeClips();
    });
  }
  loopRoll.addEventListener("click", (event) => {
    const cell = event.target.closest(".loop-cell");
    if (!cell) return;
    const key = loopTrack.value;
    if (tracks[key].clip.original) {
      const note = songStep(key, loopBarIndex, Number(cell.dataset.loopStep));
      if (note && !cell.disabled) void previewLoopNote(key, note);
      return;
    }
    if (event.detail !== 0) return;
    paintLoopCell(cell, cell.getAttribute("aria-pressed") === "true");
    storeClips();
  });

  $("#openComposer").addEventListener("click", () => {
    openTrackBar();
    looper.showModal();
    renderLooper();
  });
  $("#closeLooper").addEventListener("click", () => looper.close());
  loopTrack.addEventListener("change", () => { openTrackBar(); renderLooper(); });
  loopBar.addEventListener("change", () => {
    followOriginalBar = false;
    loopBarIndex = Number(loopBar.value);
    renderLooper();
  });
  loopLength.addEventListener("change", () => {
    tracks[loopTrack.value].clip.length = Number(loopLength.value);
    loopBarIndex = 0;
    renderLooper();
    storeClips();
  });
  function syncLoopSource(clip) {
    loopToggle.textContent = clip.enabled ? "Луп включён" : "Включить луп";
    loopToggle.setAttribute("aria-pressed", String(clip.enabled));
    restoreOriginalTrack.disabled = clip.original;
  }

  function setLoopSource(useCustomLoop, useOriginalScore) {
    const clip = tracks[loopTrack.value].clip;
    const changedView = clip.original !== useOriginalScore;
    clip.enabled = useCustomLoop;
    clip.original = useOriginalScore;
    storeClips();
    if (changedView) {
      openTrackBar();
      renderLooper();
    } else {
      syncLoopSource(clip);
    }
  }

  loopToggle.addEventListener("click", () => {
    setLoopSource(!tracks[loopTrack.value].clip.enabled, false);
  });
  restoreOriginalTrack.addEventListener("click", () => {
    setLoopSource(false, true);
    loopToggle.focus();
  });
  copyLoopBar.addEventListener("click", () => {
    const key = loopTrack.value;
    const clip = tracks[key].clip;
    for (let step = 0; step < 16; step++) {
      clip.notes[loopBarIndex * 16 + step] = stepValue(key, songStep(key, visualBar, step)) || null;
    }
    refreshRollNotes();
    storeClips();
  });
  clearLoopBar.addEventListener("click", () => {
    const start = loopBarIndex * 16;
    tracks[loopTrack.value].clip.notes.fill(null, start, start + 16);
    refreshRollNotes();
    storeClips();
  });
  $("#loopTransport").addEventListener("click", toggleDrive);
  ui.play.addEventListener("click", toggleDrive);

  const scene = $(".drive-scene");
  const road = $(".road");
  const windshield = $("#windshieldView");
  const rays = $("#gridRays");
  const crossbars = $("#gridCrossbars");
  const markings = $("#roadMarkings");
  const palms = Array.from(document.querySelectorAll(".passing-palm"));
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let roadFrame = 0;
  let previousTime = 0;
  let distance = 0;
  let roadHeight = 0;
  let roadWidth = 0;
  let horizon = 0;

  const projectDepth = (depth) => 4 / (4 + depth);
  const surface = $("#roadSurface");
  const edges = $("#roadEdges");
  const edgeGlow = $("#roadEdgeGlow");
  const fronds = [
    [56, 1, 6, 45, 28], [99, -13, 65, 2, 30], [132, -18, 163, 8, 24],
    [214, -12, 258, 49, 31], [230, 34, 252, 103, 44],
    [216, 88, 225, 156, 37], [177, 105, 168, 153, 27],
    [100, 89, 61, 164, 37], [45, 56, 14, 123, 43],
  ];
  const palmCanopy = $("#palmCanopy");
  const drawPalmPath = (d, stroke) => {
    const path = document.createElementNS(svgNamespace, "path");
    path.setAttribute("d", d);
    if (stroke) {
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", stroke);
      path.setAttribute("stroke-width", ".85");
    }
    palmCanopy.append(path);
  };

  fronds.forEach(([cx, cy, ex, ey, spread], index) => {
    const x = 141;
    const y = 81;
    const points = [];
    for (let leaflet = 2; leaflet <= 32; leaflet++) {
      const t = leaflet / 33;
      const inverse = 1 - t;
      const px = inverse * inverse * x + 2 * t * inverse * cx + t * t * ex;
      const py = inverse * inverse * y + 2 * t * inverse * cy + t * t * ey;
      const dx = inverse * (cx - x) + t * (ex - cx);
      const dy = inverse * (cy - y) + t * (ey - cy);
      const length = Math.hypot(dx, dy);
      const size = spread * Math.pow(Math.sin(Math.PI * t), .77) * (.83 + .17 * Math.cos(leaflet * 3.7 + index));
      for (const side of [-1, 1]) {
        const nx = -dy / length * side;
        const ny = dx / length * side;
        const tipX = px + nx * size * .8 + dx / length * size * .59;
        const tipY = py + ny * size * .66 + size * .31;
        points.push(`M${px} ${py} Q${px + nx * size * .54} ${py + ny * size * .34 - 4} ${tipX} ${tipY} Q${px + nx * size * .30 + 4} ${py + ny * size * .27} ${px + dx / length * 4.2} ${py + dy / length * 4.2}Z`);
      }
    }
    const shoulderX = (x + 2 * cx + ex) / 4;
    const shoulderY = (y + 2 * cy + ey) / 4;
    drawPalmPath(`M${x} ${y}Q${cx} ${cy} ${ex} ${ey}Q${shoulderX} ${shoulderY + spread * .49} ${x} ${y}Z`);
    drawPalmPath(points.join(" "));
    drawPalmPath(`M${x} ${y}Q${cx} ${cy} ${ex} ${ey}`, "#7f396b");
  });

  function renderRoad() {
    const phase = distance % 1;
    const bend = Math.sin(distance / 52 + .4) * 89;
    windshield.style.setProperty("--road-rise", `${Math.sin(distance / 24) * roadHeight * .018}px`);
    const vanishingX = 500 - steerView * 64 + bend * .7;
    windshield.style.setProperty("--mountain-shift", `${(vanishingX - 500) / 10}cqw`);
    ui.drive.style.setProperty("--cockpit-shift", `${steerView * .52}cqw`);
    const nearX = 500 - steerView * 42;
    const curve = bend * .62;
    const xAt = (offset, depth) =>
      vanishingX + (nearX + offset - vanishingX) * depth + curve * 4 * depth * (1 - depth);
    const controlX = (offset) => (vanishingX + nearX + offset) / 2 + curve * 2;
    const lineTo = (offset) => `Q${controlX(offset)} 250 ${nearX + offset} 500`;

    const shoulder = 206;
    surface.setAttribute("d", `M${vanishingX} 0 ${lineTo(shoulder)} H${nearX - shoulder} Q${controlX(-shoulder)} 250 ${vanishingX} 0Z`);
    const edgePath = `M${vanishingX} 0 ${lineTo(shoulder)} M${vanishingX} 0 ${lineTo(-shoulder)}`;
    edges.setAttribute("d", edgePath);
    edgeGlow.setAttribute("d", edgePath);

    const rayPaths = [];
    for (let lane = -24; lane <= 24; lane++) {
      if (Math.abs(lane) < 4) continue;
      rayPaths.push(`M${vanishingX} 0 ${lineTo(lane * 53)}`);
    }
    rays.setAttribute("d", rayPaths.join(" "));

    const lines = [];
    const dashes = [];
    for (let row = 0; row < 37; row++) {
      const depth = row - phase;
      const front = projectDepth(depth * 1.28);
      const back = projectDepth((depth + .60) * 1.28);
      const y = (500 * front).toFixed(2);
      lines.push(`M0 ${y}H${xAt(-shoulder, front).toFixed(2)} M${xAt(shoulder, front).toFixed(2)} ${y}H1000`);
      if (row % 2 !== Math.floor(distance) % 2) continue;
      dashes.push(`M${xAt(-6, back)} ${500 * back} L${xAt(6, back)} ${500 * back} L${xAt(6, front)} ${y} L${xAt(-6, front)} ${y}Z`);
    }
    crossbars.setAttribute("d", lines.join(" "));
    markings.setAttribute("d", dashes.join(" "));

    palms.forEach((palm, index) => {
      const row = Math.floor(index / 2);
      const side = index % 2 === 0 ? -1 : 1;
      const spacing = 5.5;
      const span = (palms.length / 2) * spacing;
      const depth = ((row * spacing + (side === 1 ? 2.4 : 1.3) - distance) % span + span) % span;
      const scale = projectDepth(depth * 1.28);
      const x = xAt(side * (410 + (row % 2) * 95), scale) * roadWidth / 1000;
      const y = horizon + roadHeight * scale;
      palm.style.transform = `translate(${x}px, ${y}px) scale(${side * scale}, ${scale})`;
      palm.style.zIndex = Math.round(scale * 100);
      palm.style.opacity = clamp(Math.min((span - depth) / 5, (depth + .5) / .95), 0, 1);
    });
  }

  function advanceRoad(time) {
    roadFrame = 0;
    if (reducedMotion.matches) {
      steerView = state.position;
      renderRoad();
      return;
    }

    const elapsed = clamp((time - previousTime) / 1000, 0, .05);
    previousTime = time;
    if (state.running) distance += elapsed * state.bpm / 20;
    steerView += (state.position - steerView) * (1 - Math.exp(-elapsed / .27));
    if (Math.abs(state.position - steerView) < .001) steerView = state.position;
    renderRoad();

    if (state.running || steerView !== state.position) roadFrame = requestAnimationFrame(advanceRoad);
  }

  function startRoad() {
    if (roadFrame) return;
    if (reducedMotion.matches) {
      steerView = state.position;
      renderRoad();
    } else {
      previousTime = performance.now();
      roadFrame = requestAnimationFrame(advanceRoad);
    }
  }

  reducedMotion.addEventListener("change", startRoad);

  function resizeScene() {
    roadHeight = road.clientHeight;
    roadWidth = road.clientWidth;
    horizon = road.offsetTop;
    renderRoad();
  }

  const sceneResize = new ResizeObserver(resizeScene);
  sceneResize.observe(scene);
  sceneResize.observe(road);
  resizeScene();
  updateSpeedDial();
  updateTelemetry();

  function cleanup(event) {
    if (event.persisted) return;
    cancelAnimationFrame(roadFrame);
    cancelAnimationFrame(wipeFrame);
    cancelAnimationFrame(leverFrame);
    sceneResize.disconnect();
    reducedMotion.removeEventListener("change", startRoad);
    for (const burst of Object.values(signalBursts)) burst.timers.forEach((timer) => window.clearTimeout(timer));
    window.clearTimeout(hornTimer);
    if (meterTimer) window.clearInterval(meterTimer);
    if (window.Tone && state.initialized) {
      Tone.Transport.stop();
      Tone.Transport.cancel(0);
    }
    parts.slice().reverse().forEach((part) => { try { part.dispose(); } catch (_) {} });
    nodes.slice().reverse().forEach((node) => { try { node.dispose(); } catch (_) {} });
  }
  window.addEventListener("pagehide", cleanup);
});
