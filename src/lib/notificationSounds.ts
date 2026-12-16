export type NotificationSoundId =
  | 'zeno-chime'
  | 'blade-runner'
  | 'alien-mother'
  | 'r2d2-c1p8'
  | 'star-trek-chirp'
  | 'harry-potter'
  | 'indiana-jones-whip'
  | 'spiderman-thwip'
  | 'wolverine-snikt'
  | 'kill-bill-whistle'
  | 'homer-doh'
  | 'road-runner'
  | 'super-mario-coin'
  | 'minions-bello'
  | 'jaws-notes'
  | 'psycho-violins'
  | 'inception-braaam'
  | 'aliens-radar'
  | 'tron-disc'
  | 'delorean-flux'
  | 'bsg-dradis'
  | 'custom-file';

export interface NotificationSoundPreset {
  id: NotificationSoundId;
  name: string;
  source: string;
  description: string;
}

export const NOTIFICATION_SOUND_PRESETS: NotificationSoundPreset[] = [
  {
    id: 'zeno-chime',
    name: 'Campanello Zeno (Predefinito)',
    source: 'Zeno',
    description: 'Tono discreto e pulito a due note',
  },
  {
    id: 'blade-runner',
    name: 'Videochiamata Esper',
    source: 'Blade Runner (2019)',
    description: 'Squillo sintetico analogico futuristico',
  },
  {
    id: 'alien-mother',
    name: 'Computer Mother (MU/TH/UR)',
    source: 'Alien',
    description: 'Sequenza rapida di impulsi data-relay',
  },
  {
    id: 'r2d2-c1p8',
    name: 'Cinguettio di C1P8 (R2-D2)',
    source: 'Guerre Stellari',
    description: 'Trillo modulato ed espressivo del droide',
  },
  {
    id: 'star-trek-chirp',
    name: 'Chirp del comunicatore',
    source: 'Star Trek',
    description: 'Classico trillo d’apertura comunicatore',
  },
  {
    id: 'harry-potter',
    name: 'Tintinnio magico (Lumos)',
    source: 'Harry Potter',
    description: 'Arpeggio cristallino luminoso di bacchetta',
  },
  {
    id: 'indiana-jones-whip',
    name: 'Frusta',
    source: 'Indiana Jones',
    description: 'Colpo secco e rapido, impossibile da ignorare',
  },
  {
    id: 'spiderman-thwip',
    name: 'Ragnatela ("Thwip")',
    source: 'Spider-Man',
    description: 'Brevissimo e discretissimo scatto del lanciaragnatele',
  },
  {
    id: 'wolverine-snikt',
    name: 'Artigli di Wolverine ("Snikt")',
    source: 'X-Men',
    description: 'Scatto metallico tagliente all’uscita delle lame',
  },
  {
    id: 'kill-bill-whistle',
    name: 'Fischio Twisted Nerve',
    source: 'Kill Bill',
    description: 'Prime note fischiettate, ideale per le email',
  },
  {
    id: 'homer-doh',
    name: 'Il "D\'oh!" di Homer',
    source: 'I Simpson',
    description: 'Esclamazione comica per avvisi o chat vivaci',
  },
  {
    id: 'road-runner',
    name: 'Beep Beep',
    source: 'Looney Tunes',
    description: 'Velocissimo, simpatico e udibile anche nel rumore',
  },
  {
    id: 'super-mario-coin',
    name: 'Moneta',
    source: 'Super Mario',
    description: 'Breve, acuto e gratificante',
  },
  {
    id: 'minions-bello',
    name: 'Risata / "Bello!" dei Minions',
    source: 'Cattivissimo Me',
    description: 'Rapida risatina allegra per sdrammatizzare',
  },
  {
    id: 'jaws-notes',
    name: 'Due note del tema',
    source: 'Lo Squalo (Jaws)',
    description: 'Due note basse e incalzanti di tensione',
  },
  {
    id: 'psycho-violins',
    name: 'Violini stridenti',
    source: 'Psycho',
    description: 'Acuti staccati ad alto impatto (cautela in ufficio!)',
  },
  {
    id: 'inception-braaam',
    name: 'Il "Braaam"',
    source: 'Inception',
    description: 'Potente suono grave e profondo di ottoni',
  },
  {
    id: 'aliens-radar',
    name: 'Radar dei Colonial Marines',
    source: 'Aliens',
    description: 'Ping discreto del rilevatore di movimento',
  },
  {
    id: 'tron-disc',
    name: 'Disco d’identità',
    source: 'Tron: Legacy',
    description: 'Suono elettronico sintetico d’attivazione',
  },
  {
    id: 'delorean-flux',
    name: 'Circuiti temporali DeLorean',
    source: 'Ritorno al Futuro',
    description: 'Tintinnio elettrico all’attivazione dei circuiti',
  },
  {
    id: 'bsg-dradis',
    name: 'Contatto DRADIS',
    source: 'Battlestar Galactica',
    description: 'Doppio impulso tattico radar CIC',
  },
];

export function isValidNotificationSoundId(val: unknown): val is NotificationSoundId {
  return (
    typeof val === 'string' &&
    (val === 'custom-file' || NOTIFICATION_SOUND_PRESETS.some((item) => item.id === val))
  );
}

export function getPresetAudioUrl(soundId: NotificationSoundId): string | null {
  if (soundId === 'custom-file') return null;
  if (!NOTIFICATION_SOUND_PRESETS.some((item) => item.id === soundId)) {
    return '/sounds/zeno-chime.mp3';
  }
  return `/sounds/${soundId}.mp3`;
}

let activeAudioElement: HTMLAudioElement | null = null;

export function stopActiveNotificationAudio(): void {
  if (activeAudioElement) {
    try {
      activeAudioElement.pause();
      activeAudioElement.currentTime = 0;
    } catch {
      // ignore pause errors
    }
    activeAudioElement = null;
  }
}

export async function readAudioFileAsPlayableDataUrl(
  file: File
): Promise<{ name: string; dataUrl: string }> {
  if (file.size > 2.5 * 1024 * 1024) {
    throw new Error('Il file audio supera il limite di 2,5 MB.');
  }
  const lower = file.name.toLowerCase();
  const isM4r = lower.endsWith('.m4r');
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Impossibile leggere il file audio selezionato.'));
    reader.readAsDataURL(file);
  });

  // Normalize .m4r MIME header to audio/mp4 so desktop browsers play iPhone ringtones smoothly
  const dataUrl = isM4r
    ? rawDataUrl.replace(/^data:[^;]*;base64,/i, 'data:audio/mp4;base64,')
    : rawDataUrl.startsWith('data:application/octet-stream;base64,') && lower.endsWith('.mp3')
    ? rawDataUrl.replace(/^data:[^;]*;base64,/i, 'data:audio/mpeg;base64,')
    : rawDataUrl;

  if (!dataUrl.startsWith('data:audio/') && !dataUrl.startsWith('data:video/mp4')) {
    throw new Error('Formato non supportato: carica un file .mp3, .m4r, .m4a, .wav o .ogg.');
  }

  // Verify browser can decode metadata
  await new Promise<void>((resolve, reject) => {
    const probe = new Audio();
    let done = false;
    const finish = (ok: boolean, msg?: string) => {
      if (done) return;
      done = true;
      probe.src = '';
      if (ok) resolve();
      else reject(new Error(msg || 'Il browser non riesce a riprodurre questo file audio.'));
    };
    const timer = window.setTimeout(() => finish(true), 2500);
    probe.onloadedmetadata = () => {
      window.clearTimeout(timer);
      finish(true);
    };
    probe.onerror = () => {
      window.clearTimeout(timer);
      finish(false, 'Il file .m4r/.mp3 non è leggibile dal browser (prova in formato .mp3).');
    };
    probe.src = dataUrl;
  });

  return { name: file.name, dataUrl };
}

let sharedAudioCtx: AudioContext | null = null;
let sharedNoiseBuffer: AudioBuffer | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
    sharedNoiseBuffer = null;
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (sharedNoiseBuffer && sharedNoiseBuffer.sampleRate === ctx.sampleRate) {
    return sharedNoiseBuffer;
  }
  const length = Math.floor(ctx.sampleRate * 1.0);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  sharedNoiseBuffer = buffer;
  return buffer;
}

function scheduleTone(
  ctx: AudioContext,
  dest: AudioNode,
  opts: {
    type?: OscillatorType;
    freqStart: number;
    freqEnd?: number;
    startOffset: number;
    duration: number;
    peakGain?: number;
    attack?: number;
    exponentialFreq?: boolean;
  }
): void {
  const t0 = ctx.currentTime + opts.startOffset;
  const tEnd = t0 + opts.duration;
  const attack = Math.min(opts.attack ?? 0.008, opts.duration * 0.4);
  const peak = opts.peakGain ?? 0.14;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(Math.max(20, opts.freqStart), t0);
  if (opts.freqEnd !== undefined) {
    if (opts.exponentialFreq !== false && opts.freqEnd > 20 && opts.freqStart > 20) {
      osc.frequency.exponentialRampToValueAtTime(opts.freqEnd, tEnd);
    } else {
      osc.frequency.linearRampToValueAtTime(opts.freqEnd, tEnd);
    }
  }

  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(peak, t0 + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, tEnd);

  osc.connect(gain);
  gain.connect(dest);
  osc.start(t0);
  osc.stop(tEnd + 0.02);
}

function playSynthFallback(soundId: NotificationSoundId = 'zeno-chime'): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-16, ctx.currentTime);
    compressor.ratio.setValueAtTime(4, ctx.currentTime);
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.85, ctx.currentTime);
    compressor.connect(master);
    master.connect(ctx.destination);

    const now = ctx.currentTime;

    switch (soundId) {
      case 'blade-runner': {
        // Warm analog Esper vid-phon tritone + echo pulse
        const notes = [523.25, 659.25, 987.77, 659.25];
        notes.forEach((f, idx) => {
          const t0 = idx * 0.11;
          const filter = ctx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(1900, now + t0);
          filter.connect(compressor);
          scheduleTone(ctx, filter, {
            type: 'sawtooth',
            freqStart: f,
            startOffset: t0,
            duration: 0.14,
            peakGain: 0.08,
          });
          scheduleTone(ctx, filter, {
            type: 'triangle',
            freqStart: f * 1.004,
            startOffset: t0,
            duration: 0.16,
            peakGain: 0.09,
          });
        });
        break;
      }

      case 'alien-mother': {
        // MU/TH/UR 6000 rapid telemetry sequence
        const seq = [1480, 1975, 1175, 2217, 1568, 2489, 1760];
        seq.forEach((freq, idx) => {
          scheduleTone(ctx, compressor, {
            type: 'square',
            freqStart: freq,
            startOffset: idx * 0.048,
            duration: 0.036,
            peakGain: 0.065,
            attack: 0.003,
          });
        });
        break;
      }

      case 'r2d2-c1p8': {
        // Expressive astro-droid chirps & warbles
        scheduleTone(ctx, compressor, {
          type: 'sine',
          freqStart: 980,
          freqEnd: 2150,
          startOffset: 0,
          duration: 0.09,
          peakGain: 0.15,
        });
        scheduleTone(ctx, compressor, {
          type: 'triangle',
          freqStart: 2400,
          freqEnd: 1320,
          startOffset: 0.1,
          duration: 0.085,
          peakGain: 0.14,
        });
        scheduleTone(ctx, compressor, {
          type: 'sine',
          freqStart: 1450,
          freqEnd: 2900,
          startOffset: 0.2,
          duration: 0.13,
          peakGain: 0.15,
        });
        scheduleTone(ctx, compressor, {
          type: 'sine',
          freqStart: 1850,
          freqEnd: 1580,
          startOffset: 0.34,
          duration: 0.09,
          peakGain: 0.12,
        });
        break;
      }

      case 'star-trek-chirp': {
        // Classic TOS communicator dual-trill chirp
        [0, 0.065, 0.13].forEach((offset, i) => {
          scheduleTone(ctx, compressor, {
            type: 'sine',
            freqStart: 1950 + i * 180,
            freqEnd: 2650 + i * 180,
            startOffset: offset,
            duration: 0.055,
            peakGain: 0.15,
            attack: 0.004,
          });
        });
        break;
      }

      case 'harry-potter': {
        // Magical wand shimmer arpeggio (celesta bell tones)
        const arp = [659.25, 783.99, 987.77, 1318.51, 1567.98, 1975.53];
        arp.forEach((freq, idx) => {
          const offset = idx * 0.055;
          scheduleTone(ctx, compressor, {
            type: 'sine',
            freqStart: freq,
            startOffset: offset,
            duration: 0.36,
            peakGain: 0.1,
            attack: 0.005,
          });
          scheduleTone(ctx, compressor, {
            type: 'triangle',
            freqStart: freq * 2,
            startOffset: offset,
            duration: 0.22,
            peakGain: 0.04,
            attack: 0.005,
          });
        });
        break;
      }

      case 'indiana-jones-whip': {
        // Rising whoosh + sharp crack transient
        const noise = ctx.createBufferSource();
        noise.buffer = getNoiseBuffer(ctx);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.setValueAtTime(2.5, now);
        bp.frequency.setValueAtTime(320, now);
        bp.frequency.exponentialRampToValueAtTime(3200, now + 0.15);
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.01, now);
        ng.gain.linearRampToValueAtTime(0.24, now + 0.12);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
        noise.connect(bp);
        bp.connect(ng);
        ng.connect(compressor);
        noise.start(now);
        noise.stop(now + 0.19);

        // Whip crack snap at 0.15s
        const snap = ctx.createBufferSource();
        snap.buffer = getNoiseBuffer(ctx);
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(1800, now + 0.15);
        const sg = ctx.createGain();
        sg.gain.setValueAtTime(0.42, now + 0.15);
        sg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        snap.connect(hp);
        hp.connect(sg);
        sg.connect(compressor);
        snap.start(now + 0.15);
        snap.stop(now + 0.23);
        break;
      }

      case 'spiderman-thwip': {
        // Ultra-fast mechanical web-shooter "thwip"
        const noise = ctx.createBufferSource();
        noise.buffer = getNoiseBuffer(ctx);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.setValueAtTime(5, now);
        bp.frequency.setValueAtTime(2400, now);
        bp.frequency.exponentialRampToValueAtTime(650, now + 0.065);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.28, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
        noise.connect(bp);
        bp.connect(g);
        g.connect(compressor);
        noise.start(now);
        noise.stop(now + 0.085);
        scheduleTone(ctx, compressor, {
          type: 'triangle',
          freqStart: 1400,
          freqEnd: 460,
          startOffset: 0,
          duration: 0.06,
          peakGain: 0.14,
          attack: 0.003,
        });
        break;
      }

      case 'wolverine-snikt': {
        // Sharp metallic blade scrape + high steel resonance ("snikt!")
        const scrape = ctx.createBufferSource();
        scrape.buffer = getNoiseBuffer(ctx);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.setValueAtTime(8, now);
        bp.frequency.setValueAtTime(2600, now);
        bp.frequency.exponentialRampToValueAtTime(6200, now + 0.11);
        const sg = ctx.createGain();
        sg.gain.setValueAtTime(0.3, now);
        sg.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
        scrape.connect(bp);
        bp.connect(sg);
        sg.connect(compressor);
        scrape.start(now);
        scrape.stop(now + 0.14);

        [2780, 4120, 5690].forEach((f, idx) => {
          scheduleTone(ctx, compressor, {
            type: 'sawtooth',
            freqStart: f,
            freqEnd: f * 1.03,
            startOffset: 0.02 + idx * 0.015,
            duration: 0.19,
            peakGain: 0.055,
            attack: 0.002,
          });
        });
        break;
      }

      case 'kill-bill-whistle': {
        // Twisted Nerve whistled motif (clear vibrato sine)
        const melody = [
          { f: 1318.5, t: 0.0, d: 0.17 },
          { f: 1480.0, t: 0.18, d: 0.17 },
          { f: 1568.0, t: 0.36, d: 0.18 },
          { f: 1480.0, t: 0.56, d: 0.16 },
          { f: 1318.5, t: 0.74, d: 0.18 },
          { f: 1174.7, t: 0.94, d: 0.2 },
          { f: 987.8, t: 1.16, d: 0.32 },
        ];
        melody.forEach((n) => {
          const osc = ctx.createOscillator();
          const lfo = ctx.createOscillator();
          const lfoGain = ctx.createGain();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(n.f, now + n.t);
          lfo.frequency.setValueAtTime(6, now + n.t);
          lfoGain.gain.setValueAtTime(14, now + n.t);
          lfo.connect(lfoGain);
          lfoGain.connect(osc.frequency);
          g.gain.setValueAtTime(0.0001, now + n.t);
          g.gain.linearRampToValueAtTime(0.14, now + n.t + 0.025);
          g.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);
          osc.connect(g);
          g.connect(compressor);
          lfo.start(now + n.t);
          osc.start(now + n.t);
          lfo.stop(now + n.t + n.d + 0.02);
          osc.stop(now + n.t + n.d + 0.02);
        });
        break;
      }

      case 'homer-doh': {
        // Comic descending vocal formant "D'oh!"
        const osc = ctx.createOscillator();
        const formant1 = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(245, now);
        osc.frequency.exponentialRampToValueAtTime(132, now + 0.25);

        formant1.type = 'bandpass';
        formant1.Q.setValueAtTime(4.2, now);
        formant1.frequency.setValueAtTime(780, now);
        formant1.frequency.exponentialRampToValueAtTime(440, now + 0.25);

        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.28, now + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.27);

        osc.connect(formant1);
        formant1.connect(g);
        g.connect(compressor);
        osc.start(now);
        osc.stop(now + 0.28);
        break;
      }

      case 'road-runner': {
        // Crisp double "Beep Beep!"
        [0, 0.12].forEach((offset) => {
          scheduleTone(ctx, compressor, {
            type: 'sawtooth',
            freqStart: 1380,
            freqEnd: 1720,
            startOffset: offset,
            duration: 0.075,
            peakGain: 0.13,
            attack: 0.004,
          });
        });
        break;
      }

      case 'super-mario-coin': {
        // B5 -> E6 bright arcade coin chime
        scheduleTone(ctx, compressor, {
          type: 'square',
          freqStart: 987.77,
          startOffset: 0,
          duration: 0.08,
          peakGain: 0.09,
          attack: 0.003,
        });
        scheduleTone(ctx, compressor, {
          type: 'square',
          freqStart: 1318.51,
          startOffset: 0.08,
          duration: 0.34,
          peakGain: 0.095,
          attack: 0.003,
        });
        break;
      }

      case 'minions-bello': {
        // Playful high-pitched formant giggle ("Be-llooo!")
        const hops = [
          { f1: 540, f2: 740, t: 0.0, d: 0.08 },
          { f1: 720, f2: 980, t: 0.095, d: 0.11 },
          { f1: 880, f2: 1180, t: 0.22, d: 0.085 },
          { f1: 960, f2: 1240, t: 0.32, d: 0.12 },
        ];
        hops.forEach((h) => {
          const osc = ctx.createOscillator();
          const bp = ctx.createBiquadFilter();
          const g = ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(h.f1, now + h.t);
          osc.frequency.exponentialRampToValueAtTime(h.f2, now + h.t + h.d);
          bp.type = 'bandpass';
          bp.Q.setValueAtTime(3.2, now + h.t);
          bp.frequency.setValueAtTime(1450, now + h.t);
          g.gain.setValueAtTime(0.001, now + h.t);
          g.gain.linearRampToValueAtTime(0.22, now + h.t + 0.015);
          g.gain.exponentialRampToValueAtTime(0.001, now + h.t + h.d);
          osc.connect(bp);
          bp.connect(g);
          g.connect(compressor);
          osc.start(now + h.t);
          osc.stop(now + h.t + h.d + 0.02);
        });
        break;
      }

      case 'jaws-notes': {
        // E2 -> F2 pulsing low brass/strings motif
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(420, now);
        lp.connect(compressor);
        [
          { f: 82.41, t: 0, d: 0.22 },
          { f: 87.31, t: 0.24, d: 0.18 },
          { f: 82.41, t: 0.48, d: 0.2 },
          { f: 87.31, t: 0.7, d: 0.24 },
        ].forEach((n) => {
          scheduleTone(ctx, lp, {
            type: 'sawtooth',
            freqStart: n.f,
            startOffset: n.t,
            duration: n.d,
            peakGain: 0.24,
            attack: 0.02,
          });
        });
        break;
      }

      case 'psycho-violins': {
        // High staccato dissonant string bursts
        [0, 0.13, 0.26, 0.39].forEach((offset) => {
          [1244.5, 1318.5, 1396.9].forEach((f) => {
            scheduleTone(ctx, compressor, {
              type: 'sawtooth',
              freqStart: f,
              freqEnd: f * 1.015,
              startOffset: offset,
              duration: 0.095,
              peakGain: 0.055,
              attack: 0.004,
            });
          });
        });
        break;
      }

      case 'inception-braaam': {
        // Deep cinematic brass horn swell
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(140, now);
        lp.frequency.exponentialRampToValueAtTime(820, now + 0.18);
        lp.frequency.exponentialRampToValueAtTime(210, now + 0.85);
        lp.connect(compressor);
        [55, 55.4, 110, 164.81].forEach((f) => {
          scheduleTone(ctx, lp, {
            type: 'sawtooth',
            freqStart: f,
            freqEnd: f * 0.985,
            startOffset: 0,
            duration: 0.85,
            peakGain: 0.12,
            attack: 0.06,
          });
        });
        break;
      }

      case 'aliens-radar': {
        // Colonial Marines motion tracker ping (double pulse)
        [0, 0.24].forEach((offset, idx) => {
          scheduleTone(ctx, compressor, {
            type: 'sine',
            freqStart: idx === 0 ? 1960 : 2120,
            freqEnd: idx === 0 ? 1820 : 1940,
            startOffset: offset,
            duration: 0.16,
            peakGain: idx === 0 ? 0.14 : 0.17,
            attack: 0.003,
          });
        });
        break;
      }

      case 'tron-disc': {
        // Electronic identity disc whoosh + digital chime
        scheduleTone(ctx, compressor, {
          type: 'sawtooth',
          freqStart: 130,
          freqEnd: 520,
          startOffset: 0,
          duration: 0.18,
          peakGain: 0.09,
          attack: 0.015,
        });
        scheduleTone(ctx, compressor, {
          type: 'triangle',
          freqStart: 1760,
          freqEnd: 880,
          startOffset: 0.11,
          duration: 0.22,
          peakGain: 0.13,
          attack: 0.004,
        });
        break;
      }

      case 'delorean-flux': {
        // Flux capacitor electric shimmer + rising chime
        const arc = ctx.createBufferSource();
        arc.buffer = getNoiseBuffer(ctx);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.setValueAtTime(6, now);
        bp.frequency.setValueAtTime(900, now);
        bp.frequency.exponentialRampToValueAtTime(4200, now + 0.22);
        const ag = ctx.createGain();
        ag.gain.setValueAtTime(0.16, now);
        ag.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        arc.connect(bp);
        bp.connect(ag);
        ag.connect(compressor);
        arc.start(now);
        arc.stop(now + 0.25);

        [880, 1174.66, 1760, 2349.32].forEach((f, idx) => {
          scheduleTone(ctx, compressor, {
            type: 'sine',
            freqStart: f,
            startOffset: 0.04 + idx * 0.055,
            duration: 0.18,
            peakGain: 0.09,
            attack: 0.004,
          });
        });
        break;
      }

      case 'bsg-dradis': {
        // Battlestar Galactica DRADIS contact sweep
        scheduleTone(ctx, compressor, {
          type: 'sine',
          freqStart: 1320,
          freqEnd: 1580,
          startOffset: 0,
          duration: 0.09,
          peakGain: 0.14,
          attack: 0.004,
        });
        scheduleTone(ctx, compressor, {
          type: 'sine',
          freqStart: 1680,
          freqEnd: 1320,
          startOffset: 0.11,
          duration: 0.11,
          peakGain: 0.14,
          attack: 0.004,
        });
        break;
      }

      case 'zeno-chime':
      default: {
        scheduleTone(ctx, compressor, {
          type: 'sine',
          freqStart: 784,
          freqEnd: 1046.5,
          startOffset: 0,
          duration: 0.22,
          peakGain: 0.11,
          attack: 0.008,
        });
        break;
      }
    }
  } catch {
    // ignore Web Audio restrictions
  }
}

export function playNotificationSoundPreset(
  soundId: NotificationSoundId = 'zeno-chime',
  customDataUrl?: string | null
): void {
  const src =
    soundId === 'custom-file'
      ? customDataUrl || '/sounds/zeno-chime.mp3'
      : getPresetAudioUrl(soundId) || '/sounds/zeno-chime.mp3';

  if (typeof Audio !== 'undefined') {
    try {
      stopActiveNotificationAudio();
      const audio = new Audio(src);
      audio.volume = 0.85;
      activeAudioElement = audio;
      audio.onended = () => {
        if (activeAudioElement === audio) {
          activeAudioElement = null;
        }
      };
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        void playPromise.catch(() => {
          if (activeAudioElement === audio) {
            activeAudioElement = null;
          }
          playSynthFallback(soundId);
        });
      }
      return;
    } catch {
      // fall through to Web Audio synth fallback
    }
  }
  playSynthFallback(soundId);
}
