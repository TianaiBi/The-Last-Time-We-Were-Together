/* Real-time analog TV receiver: Canvas 2D, zero external dependencies. */
(function (root) {
  const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
  const smooth = v => {
    const t = clamp(v);
    return t * t * (3 - 2 * t);
  };

  // Broad reception interference curve, independent of channel selection.
  const reception = x => smooth((x - 35) / 20) * (1 - smooth((x - 70) / 18));

  class Motion {
    constructor(value = 0, now = 0) {
      this.value = value;
      this.time = now;
      this.energy = 0;
      this.speed = 0;
    }

    begin(now) {
      this.time = now;
    }

    move(value, now) {
      const dt = Math.max(16, now - this.time) / 1000;
      this.speed = Math.abs(value - this.value) / dt;
      this.energy = Math.max(this.energy, clamp(this.speed / 180));
      this.value = value;
      this.time = now;
    }

    step(dt, w, active = true) {
      this.energy *= Math.exp(-Math.max(0, dt) / 0.24);
      // Combine tuning motion with detuning and hidden-channel interference.
      const between = 1 - Math.max(...w);
      return active
        ? clamp(this.energy * 0.88 + Math.max(reception(this.value) * 0.40, between * 0.55, w[1] * 0.72))
        : 0;
    }
  }

  function create(canvas, videos) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;

    const W = 640;
    const H = 480;
    canvas.width = W;
    canvas.height = H;

    const frame = document.createElement('canvas');
    frame.width = W;
    frame.height = H;
    const src = frame.getContext('2d', { alpha: false });

    const warped = document.createElement('canvas');
    warped.width = W;
    warped.height = H;
    const warp = warped.getContext('2d', { alpha: false });

    const snow = document.createElement('canvas');
    snow.width = 320;
    snow.height = 240;
    const noise = snow.getContext('2d');
    const pixels = noise.createImageData(320, 240);

    let nextNoise = 0;
    let nextTear = 0;
    let tearSlices = [];
    let nextBlock = 0;
    let glitchBlocks = [];
    let enabled = true;
    let last = 0;
    let intensity = 0;
    let staticGain;
    let audio;

    const motion = new Motion(0, performance.now());

    function setupAudio(context) {
      if (staticGain) return;
      audio = context;

      // Generate looping bandpass-filtered white noise for TV static.
      const buffer = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) {
        samples[i] = Math.random() * 2 - 1;
      }

      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.loop = true;

      const filter = audio.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1900;
      filter.Q.value = 0.65;

      staticGain = audio.createGain();
      staticGain.gain.value = 0;

      source.connect(filter);
      filter.connect(staticGain);
      staticGain.connect(audio.destination);
      source.start();
    }

    function silence() {
      if (staticGain) {
        staticGain.gain.setTargetAtTime(0, audio.currentTime, 0.02);
      }
    }

    function render(now, weights, active, volume) {
      // Cap frame rate at ~30 FPS.
      const dt = last ? (now - last) / 1000 : 1 / 30;
      if (dt < 1 / 30) return;
      last = now;

      intensity = motion.step(dt, weights, active && enabled);

      if (staticGain) {
        const targetGain = active && enabled ? volume * intensity * 0.035 : 0;
        staticGain.gain.setTargetAtTime(targetGain, audio.currentTime, 0.04);
      }

      if (!enabled) {
        canvas.hidden = true;
        return;
      }
      if (videos.some(v => v.readyState < 2)) return;

      // Composite source videos additively according to channel weights.
      src.globalCompositeOperation = 'source-over';
      src.globalAlpha = 1;
      src.fillStyle = '#000';
      src.fillRect(0, 0, W, H);

      src.globalCompositeOperation = 'lighter';
      videos.forEach((v, i) => {
        if (!weights[i]) return;
        src.globalAlpha = weights[i];
        const scale = Math.min(W / v.videoWidth, H / v.videoHeight);
        const width = v.videoWidth * scale;
        const height = v.videoHeight * scale;
        src.drawImage(v, (W - width) / 2, (H - height) / 2, width, height);
      });

      src.globalAlpha = 1;
      src.globalCompositeOperation = 'source-over';

      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);

      const hidden = active ? weights[1] : 0;

      if (intensity > 0.015) {
        // Horizontal sync drift and rolling wave distortion.
        const t = now / 1000;
        const bandY = ((t * 140) % (H + 150)) - 75;
        const breathing = 0.80 + 0.20 * Math.sin(t * 3.5 + Math.sin(t * 0.9));
        const strength = intensity * (7 + hidden * 30) * breathing;

        for (let y = 0; y < H; y += 2) {
          const wave = Math.sin(y * 0.019 + t * 9.5) * 0.35 + Math.sin(y * 0.057 - t * 6.0) * 0.15;
          const tear = Math.tanh((y - bandY) / 5) - Math.tanh((y - bandY - 52) / 8);
          const dx = Math.round(strength * (wave + tear * 0.5) + Math.sin(t * 11) * intensity * 4);

          warp.drawImage(frame, 0, y, W, 2, dx, y, W, 2);
          if (dx > 0) warp.drawImage(frame, W - dx, y, dx, 2, 0, y, dx, 2);
          if (dx < 0) warp.drawImage(frame, 0, y, -dx, 2, W + dx, y, -dx, 2);
        }

        ctx.filter = `saturate(${1 - hidden * 0.55}) blur(${hidden * 0.45}px)`;
        ctx.drawImage(warped, 0, 0);

        // Sharp horizontal tearing slices.
        if (now >= nextTear) {
          nextTear = now + 180 + Math.random() * 160 - motion.energy * 100;
          tearSlices = [];
          if (Math.random() < 0.65 + motion.energy * 0.30) {
            const count = 2 + Math.floor(intensity * 8);
            for (let i = 0; i < count; i++) {
              const h = 3 + Math.floor(Math.random() * 16);
              tearSlices.push({
                y: Math.floor(Math.random() * (H - h)),
                h,
                shift: (Math.random() < 0.5 ? -1 : 1) * (12 + Math.random() * 38)
              });
            }
          }
        }

        for (const slice of tearSlices) {
          const dx = Math.round(slice.shift * intensity);
          ctx.drawImage(warped, 0, slice.y, W, slice.h, dx, slice.y, W, slice.h);
          if (dx > 0) ctx.drawImage(warped, W - dx, slice.y, dx, slice.h, 0, slice.y, dx, slice.h);
          if (dx < 0) ctx.drawImage(warped, 0, slice.y, -dx, slice.h, W + dx, slice.y, -dx, slice.h);
        }

        // Translucent luminance bars overlaid on tear slices.
        for (const slice of tearSlices) {
          if (Math.random() < 0.65) {
            const blockW = 50 + Math.random() * (W * 0.55);
            const blockX = Math.random() * (W - blockW);
            const alpha = (0.08 + Math.random() * 0.18) * intensity;
            ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
            ctx.fillRect(blockX, slice.y, blockW, slice.h);
          }
        }

        // Thin horizontal VHS tape dropout streaks.
        const dropoutCount = Math.floor(intensity * 6);
        for (let i = 0; i < dropoutCount; i++) {
          if (Math.random() < 0.5) {
            const dy = Math.random() * H;
            const dw = 20 + Math.random() * 140;
            const dx = Math.random() * (W - dw);
            ctx.fillStyle = `rgba(255, 255, 255, ${0.25 + Math.random() * 0.45})`;
            ctx.fillRect(dx, dy, dw, 1 + Math.random() * 2);
          }
        }

        // Delayed ghosting echo following the warped raster.
        ctx.globalAlpha = intensity * 0.24;
        ctx.drawImage(warped, 12 + intensity * 22, 0);
        ctx.globalAlpha = 1;
        ctx.filter = 'none';

        // Refresh static snow texture periodically.
        if (now >= nextNoise) {
          nextNoise = now + 65;
          for (let i = 0; i < pixels.data.length; i += 4) {
            const v = Math.random() * 255;
            pixels.data[i] = v;
            pixels.data[i + 1] = v;
            pixels.data[i + 2] = v;
            pixels.data[i + 3] = 255;
          }
          noise.putImageData(pixels, 0, 0);
        }

        ctx.globalAlpha = intensity * 0.25 + hidden * 0.16;
        ctx.drawImage(snow, 0, 0, W, H);
        ctx.globalAlpha = 1;

        // Rectangular glitch blocks (displaced copy, snow patch, dark, bright, invert).
        if (now >= nextBlock) {
          nextBlock = now + 50 + Math.random() * 100 - motion.energy * 35;
          glitchBlocks = [];
          const blockCount = Math.floor(intensity * 10);
          for (let i = 0; i < blockCount; i++) {
            const bw = 24 + Math.random() * 190;
            const bh = 6 + Math.random() * 50;
            const bx = Math.random() * (W - bw);
            const by = Math.random() * (H - bh);
            const r = Math.random();
            const type =
              r < 0.35 ? 'copy' :
              r < 0.60 ? 'snow' :
              r < 0.78 ? 'dark' :
              r < 0.92 ? 'bright' : 'invert';

            glitchBlocks.push({
              x: bx,
              y: by,
              w: bw,
              h: bh,
              type,
              sx: Math.random() * (W - bw),
              sy: Math.random() * (H - bh),
              alpha: 0.35 + Math.random() * 0.55
            });
          }
        }

        for (const b of glitchBlocks) {
          if (b.type === 'copy') {
            ctx.drawImage(warped, b.sx, b.sy, b.w, b.h, b.x, b.y, b.w, b.h);
          } else if (b.type === 'snow') {
            ctx.globalAlpha = Math.min(1, b.alpha * intensity * 1.4);
            ctx.drawImage(snow, b.x / 2, b.y / 2, b.w / 2, b.h / 2, b.x, b.y, b.w, b.h);
            ctx.globalAlpha = 1;
          } else if (b.type === 'dark') {
            ctx.fillStyle = `rgba(0, 0, 0, ${b.alpha * intensity})`;
            ctx.fillRect(b.x, b.y, b.w, b.h);
          } else if (b.type === 'bright') {
            ctx.fillStyle = `rgba(255, 255, 255, ${(0.12 + Math.random() * 0.25) * intensity})`;
            ctx.fillRect(b.x, b.y, b.w, b.h);
          } else if (b.type === 'invert') {
            ctx.globalCompositeOperation = 'difference';
            ctx.fillStyle = `rgba(220, 220, 220, ${0.7 * intensity})`;
            ctx.fillRect(b.x, b.y, b.w, b.h);
            ctx.globalCompositeOperation = 'source-over';
          }
        }

        // Full-frame exposure flicker and brief signal dropouts.
        if (Math.random() < intensity * 0.5) {
          const roll = Math.random();
          if (roll < 0.14 && intensity > 0.45) {
            ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
          } else if (roll < 0.38) {
            ctx.fillStyle = `rgba(255, 255, 255, ${intensity * (0.08 + Math.random() * 0.16)})`;
          } else {
            ctx.fillStyle = `rgba(0, 0, 0, ${intensity * (0.25 + Math.random() * 0.4)})`;
          }
          ctx.fillRect(0, 0, W, H);
        }

        // Rolling dark tracking band.
        const bandPos = ((now * 0.04) % (H + 40)) - 40;
        ctx.fillStyle = `rgba(0, 0, 0, ${intensity * 0.24})`;
        ctx.fillRect(0, bandPos, W, 28);
      } else {
        ctx.drawImage(frame, 0, 0);
      }

      // CRT scanlines.
      ctx.fillStyle = 'rgba(0, 0, 0, 0.075)';
      for (let y = 1; y < H; y += 3) {
        ctx.fillRect(0, y, W, 1);
      }

      // Subtle corner vignette.
      const vignette = ctx.createRadialGradient(W / 2, H / 2, H * 0.27, W / 2, H / 2, W * 0.65);
      vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
      vignette.addColorStop(1, 'rgba(0, 0, 0, 0.25)');
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, W, H);

      canvas.hidden = false;
    }

    return {
      motion,
      setupAudio,
      silence,
      render,
      toggle() {
        enabled = !enabled;
        if (!enabled) {
          canvas.hidden = true;
          silence();
        }
        return enabled;
      },
      get intensity() {
        return intensity;
      },
      get enabled() {
        return enabled;
      }
    };
  }

  const api = { Motion, create, reception };
  if (typeof module !== 'undefined') {
    module.exports = api;
  } else {
    root.AnalogTV = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);