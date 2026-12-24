import { useState, useEffect, useRef, useCallback } from 'react';

type SoundType = 'brown' | 'rain' | 'flight' | 'ocean' | 'forest' | 'cafe' | 'white';

function createNoiseBuffer(ctx: AudioContext, type: 'white' | 'brown' | 'pink'): AudioBuffer {
  const bufferSize = 3 * ctx.sampleRate;
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const output = buffer.getChannelData(0);

  if (type === 'white') {
    for (let i = 0; i < bufferSize; i++) {
      output[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  if (type === 'brown') {
    let lastOut = 0.0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.02 * white) / 1.02;
      output[i] = lastOut * 3.5;
    }
    return buffer;
  }

  // Pink noise (Paul Kellet's refined filter) for natural rain/wind/cabin textures
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < bufferSize; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    output[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
  }
  return buffer;
}

export default function FocusAudioPlayer() {
  const [isPlaying, setIsPlaying] = useState(false);
  const [soundType, setSoundType] = useState<SoundType>('rain');
  const [volume, setVolume] = useState(0.3);
  const [isMinimized, setIsMinimized] = useState(true);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const activeNodesRef = useRef<AudioNode[]>([]);
  const volumeRef = useRef(volume);

  const stopAudio = useCallback(() => {
    for (const node of activeNodesRef.current) {
      try {
        (node as AudioBufferSourceNode | OscillatorNode).stop?.();
      } catch {
        // ignore if node has no stop() or already stopped
      }
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    }
    activeNodesRef.current = [];
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      try {
        audioCtxRef.current.suspend();
      } catch {
        // ignore
      }
    }
  }, []);

  const startAudio = useCallback((type: SoundType) => {
    stopAudio();

    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;

    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      audioCtxRef.current = new AudioContextClass();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') {
      ctx.resume();
    }

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(volumeRef.current, ctx.currentTime);
    masterGain.connect(ctx.destination);
    gainNodeRef.current = masterGain;

    const nodes: AudioNode[] = [masterGain];

    const addNoiseLayer = (
      noiseKind: 'white' | 'brown' | 'pink',
      filterType: BiquadFilterType,
      freq: number,
      q: number,
      layerGainValue: number,
    ) => {
      const source = ctx.createBufferSource();
      source.buffer = createNoiseBuffer(ctx, noiseKind);
      source.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(freq, ctx.currentTime);
      filter.Q.setValueAtTime(q, ctx.currentTime);

      const layerGain = ctx.createGain();
      layerGain.gain.setValueAtTime(layerGainValue, ctx.currentTime);

      source.connect(filter);
      filter.connect(layerGain);
      layerGain.connect(masterGain);
      source.start();

      nodes.push(source, filter, layerGain);
      return { source, filter, layerGain };
    };

    if (type === 'white') {
      addNoiseLayer('white', 'highpass', 900, 0.7, 0.35);
    } else if (type === 'brown') {
      addNoiseLayer('brown', 'lowpass', 380, 0.7, 0.9);
    } else if (type === 'rain') {
      // Layered steady rainfall + soft raindrop shimmer
      addNoiseLayer('pink', 'bandpass', 950, 0.6, 0.85);
      addNoiseLayer('white', 'bandpass', 3400, 1.2, 0.16);
    } else if (type === 'flight') {
      // Airplane cabin airflow + subtle low-frequency engine drone
      addNoiseLayer('brown', 'lowpass', 320, 0.8, 0.85);
      addNoiseLayer('pink', 'bandpass', 620, 0.9, 0.32);

      const oscLow = ctx.createOscillator();
      oscLow.type = 'sine';
      oscLow.frequency.setValueAtTime(58, ctx.currentTime);
      const oscLowGain = ctx.createGain();
      oscLowGain.gain.setValueAtTime(0.08, ctx.currentTime);
      oscLow.connect(oscLowGain);
      oscLowGain.connect(masterGain);
      oscLow.start();

      const oscHarmonic = ctx.createOscillator();
      oscHarmonic.type = 'sine';
      oscHarmonic.frequency.setValueAtTime(116, ctx.currentTime);
      const oscHarmonicGain = ctx.createGain();
      oscHarmonicGain.gain.setValueAtTime(0.035, ctx.currentTime);
      oscHarmonic.connect(oscHarmonicGain);
      oscHarmonicGain.connect(masterGain);
      oscHarmonic.start();

      nodes.push(oscLow, oscLowGain, oscHarmonic, oscHarmonicGain);
    } else if (type === 'ocean') {
      // Brown/pink noise modulated by a slow wave-swell LFO
      const { filter } = addNoiseLayer('pink', 'lowpass', 420, 0.7, 0.85);
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(0.12, ctx.currentTime);
      const lfoGain = ctx.createGain();
      lfoGain.gain.setValueAtTime(240, ctx.currentTime);
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      lfo.start();
      nodes.push(lfo, lfoGain);
    } else if (type === 'forest') {
      // Gentle wind-through-leaves breeze with slow modulation
      const { filter } = addNoiseLayer('pink', 'bandpass', 720, 0.9, 0.65);
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(0.18, ctx.currentTime);
      const lfoGain = ctx.createGain();
      lfoGain.gain.setValueAtTime(220, ctx.currentTime);
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      lfo.start();
      nodes.push(lfo, lfoGain);
    } else if (type === 'cafe') {
      addNoiseLayer('brown', 'lowpass', 480, 0.7, 0.75);
      addNoiseLayer('pink', 'bandpass', 1200, 1.1, 0.22);
    }

    activeNodesRef.current = nodes;
  }, [stopAudio]);

  useEffect(() => {
    if (isPlaying) {
      startAudio(soundType);
    } else {
      stopAudio();
    }
    return () => stopAudio();
  }, [isPlaying, soundType, startAudio, stopAudio]);

  useEffect(() => {
    volumeRef.current = volume;
    if (gainNodeRef.current && audioCtxRef.current) {
      gainNodeRef.current.gain.setValueAtTime(volume, audioCtxRef.current.currentTime);
    }
  }, [volume]);

  return (
    <div className={`focus-audio-widget ${isMinimized ? 'minimized' : ''}`}>
      {isMinimized ? (
        <button
          type="button"
          className="focus-audio-pill"
          onClick={() => setIsMinimized(false)}
          title="Open Study Ambience / Focus Sound"
        >
          <span>🎧 Focus Ambience</span>
          {isPlaying && <span className="playing-pulse">●</span>}
        </button>
      ) : (
        <div className="focus-audio-card card">
          <div className="focus-audio-head">
            <span className="focus-title">🎧 Study Focus Ambience</span>
            <button
              type="button"
              className="btn-close-widget"
              onClick={() => setIsMinimized(true)}
              aria-label="Minimize focus audio player"
            >
              −
            </button>
          </div>

          <div className="focus-audio-controls">
            <button
              type="button"
              className={`btn-play-pause ${isPlaying ? 'active' : ''}`}
              onClick={() => setIsPlaying(!isPlaying)}
            >
              {isPlaying ? '⏸ Pause' : '▶ Play'}
            </button>

            <select
              value={soundType}
              onChange={(e) => setSoundType(e.target.value as SoundType)}
              className="sound-select"
            >
              <option value="rain">🌧️ Rain Sounds</option>
              <option value="flight">✈️ Flight Cabin Sounds</option>
              <option value="brown">🤎 Brown Noise (Deep Focus)</option>
              <option value="ocean">🌊 Ocean Waves</option>
              <option value="forest">🌲 Forest Breeze</option>
              <option value="cafe">☕ Soft Café Ambience</option>
              <option value="white">⚪ White Noise</option>
            </select>
          </div>

          <div className="volume-slider-group">
            <span className="volume-icon">🔊</span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={volume}
              onChange={(e) => setVolume(parseFloat(e.target.value))}
              aria-label="Ambience volume"
            />
            <span className="volume-pct">{Math.round(volume * 100)}%</span>
          </div>
        </div>
      )}
    </div>
  );
}
