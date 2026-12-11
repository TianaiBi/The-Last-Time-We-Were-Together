'use strict';
const $ = id => document.getElementById(id);
const videos = [$('ch1'), $('inter'), $('ch2')];
const analog = AnalogTV.create($('analogScreen'), videos);
const names = ['CH 1', 'INTER-CHANNEL', 'CH 2'];
let running = false,
  busy = false,
  buffering = false,
  muted = false,
  failed = false;
let loopDuration = 0,
  loops = 0,
  bufferSince = 0;
let audioContext, gains;
const status = message => {
  $('status').textContent = /Unable|failed|timed out|Could not|different durations/i.test(message)
    ? message
    : '';
};
function mix() {
  const w = SignalMix.weights($('tuning').value);
  SignalMix.layerOpacity(w).forEach((a, i) => {
    videos[i].style.opacity = a;
  });
  const volume = muted ? 0 : Number($('volume').value) / 100;
  const audio = SignalMix.audioWeights(w);
  videos.forEach((v, i) => {
    if (gains) gains[i].gain.setTargetAtTime(volume * audio[i], audioContext.currentTime, 0.025);
    else v.volume = volume * audio[i];
  });
  $('frequency').value = Number($('tuning').value).toFixed(1).padStart(4, '0');
  $('channel').value =
    w[0] === 1 ? 'CH 1' : w[2] === 1 ? 'CH 2' : w[1] === 1 ? 'INTER-CHANNEL' : '—';
  $('volumeText').value = `${$('volume').value}%`;
  return w;
}
function pauseAll() {
  videos.forEach(v => {
    v.pause();
    v.playbackRate = 1;
  });
}
function stop(message) {
  running = false;
  buffering = false;
  $('exhibition').disabled = true;
  pauseAll();
  analog?.silence();
  $('power').textContent = 'Resume';
  $('lamp').classList.remove('on');
  status(message);
  window.dispatchEvent(new Event('television-stopped'));
}
function fail(message) {
  failed = true;
  stop(message);
  $('power').disabled = true;
  $('restart').disabled = true;
}
function waitFor(v, predicate, event) {
  if (predicate()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = error => {
      clearTimeout(timer);
      v.removeEventListener(event, check);
      v.removeEventListener('error', bad);
      error ? reject(error) : resolve();
    };
    const check = () => {
      if (predicate()) finish();
    };
    const bad = () => finish(new Error('Video loading failed. Check the file names and format.'));
    const timer = setTimeout(
      () => finish(new Error('Video loading timed out. Check the files and reload.')),
      20000
    );
    v.addEventListener(event, check);
    v.addEventListener('error', bad);
  });
}
async function seekAll(time) {
  videos.forEach(v => {
    v.playbackRate = 1;
    if (Math.abs(v.currentTime - time) > 0.005) v.currentTime = time;
  });
  await Promise.all(videos.map(v => waitFor(v, () => !v.seeking && v.readyState >= 2, 'seeked')));
}
async function playAll() {
  try {
    await Promise.all(videos.map(v => v.play()));
  } catch (error) {
    pauseAll();
    throw error;
  }
}
function setupAudio() {
  if (audioContext) return;
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return; // Desktop browsers also support native media volume.
  audioContext = new Audio();
  analog?.setupAudio(audioContext);
  gains = videos.map(v => {
    const gain = audioContext.createGain();
    gain.gain.value = 0;
    audioContext.createMediaElementSource(v).connect(gain);
    gain.connect(audioContext.destination);
    v.volume = 1;
    return gain;
  });
}
async function start(fromBeginning = false) {
  if (busy || failed || !loopDuration) return;
  busy = true;
  $('power').disabled = true;
  $('restart').disabled = true;
  try {
    // Resume audio immediately inside the user's click gesture.
    setupAudio();
    if (audioContext) await audioContext.resume();
    mix();
    pauseAll();
    await seekAll(fromBeginning || videos[0].ended ? 0 : videos[0].currentTime);
    await playAll();
    if (document.hidden) {
      stop('Playback paused while the page was hidden.');
      return;
    }
    running = true;
    buffering = false;
    $('exhibition').disabled = !document.querySelector('.screen').requestFullscreen;
    $('curtain').hidden = true;
    $('power').textContent = 'Pause';
    $('lamp').classList.add('on');
    status('Playing on a shared timeline.');
  } catch (error) {
    stop(`Could not start playback: ${error.message} Click Resume to retry.`);
  } finally {
    busy = false;
    $('power').disabled = failed;
    $('restart').disabled = failed;
  }
}
async function wrap() {
  if (busy) return;
  busy = true;
  pauseAll();
  try {
    await seekAll(0);
    if (running) {
      await playAll();
      if (!running || document.hidden) pauseAll();
      else loops++;
    }
  } catch (error) {
    stop(`Loop failed: ${error.message}`);
  } finally {
    busy = false;
  }
}
async function recover() {
  if (busy) return;
  busy = true;
  try {
    await seekAll(videos[0].currentTime);
    if (running) {
      await playAll();
      if (!running || document.hidden) pauseAll();
      else {
        buffering = false;
        status('Playback synchronized.');
      }
    }
  } catch (error) {
    stop(`Recovery failed: ${error.message}`);
  } finally {
    busy = false;
  }
}
function tick(now) {
  if (running && !busy) {
    if (videos[0].ended || videos[0].currentTime >= loopDuration - 0.035) wrap();
    else if (buffering) {
      if (videos.every(v => v.readyState >= 3 && !v.seeking)) recover();
      else if (now - bufferSince > 20000)
        stop('Buffering timed out. Click Resume or check the video files and reload.');
    } else {
      const master = videos[0].currentTime;
      videos.slice(1).forEach(v => {
        if (v.seeking) return;
        const drift = v.currentTime - master;
        if (Math.abs(drift) > 0.08) {
          v.currentTime = master;
          v.playbackRate = 1;
        } else v.playbackRate = Math.abs(drift) > 0.025 ? (drift > 0 ? 0.98 : 1.02) : 1;
      });
    }
  }
  analog?.render(
    now,
    SignalMix.weights($('tuning').value),
    running && !busy && !buffering,
    muted ? 0 : Number($('volume').value) / 100
  );
  requestAnimationFrame(tick);
}
videos.forEach((v, i) => {
  v.addEventListener('error', () =>
    fail(
      `Unable to load ${names[i]}. Check the file names and MP4 encoding in final channels/, then reload.`
    )
  );
  v.addEventListener('waiting', () => {
    if (running && !busy && !buffering) {
      buffering = true;
      bufferSince = performance.now();
      pauseAll();
      status('Buffering; all channels paused to stay synchronized.');
    }
  });
});
$('power').onclick = () => {
  if (running && !busy) stop('All channels paused at their current position.');
  else start();
};
$('restart').onclick = () => {
  if (!busy) {
    running = false;
    start(true);
  }
};
$('tuning').addEventListener('pointerdown', () => analog?.motion.begin(performance.now()));
$('tuning').oninput = () => {
  analog?.motion.move(Number($('tuning').value), performance.now());
  mix();
};
$('effectsToggle').onclick = () => {
  const enabled = analog?.toggle() || false;
  $('effectsToggle').textContent = `Glitch: ${enabled ? 'On' : 'Off'}`;
  $('effectsToggle').setAttribute('aria-pressed', String(enabled));
};
if (!analog) {
  $('effectsToggle').disabled = true;
  $('effectsToggle').textContent = 'Glitch unavailable';
}
$('volume').oninput = mix;
$('mute').onclick = () => {
  muted = !muted;
  $('mute').textContent = muted ? 'Unmute' : 'Mute';
  $('mute').setAttribute('aria-pressed', String(muted));
  mix();
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden && running) stop('Playback paused while the page was hidden.');
});
$('power').disabled = true;
Promise.all(
  videos.map(v => waitFor(v, () => Number.isFinite(v.duration) && v.duration > 0, 'loadedmetadata'))
)
  .then(() => {
    if (failed) return;
    loopDuration = Math.min(...videos.map(v => v.duration));
    $('power').disabled = false;
    status(
      Math.max(...videos.map(v => v.duration)) - loopDuration > 0.1
        ? 'Videos have different durations. All channels will loop at the shortest duration.'
        : 'Ready.'
    );
  })
  .catch(error => fail(error.message));
mix();
requestAnimationFrame(tick);

// Physical knob uses exactly the same mixing and motion path as the mouse slider.
window.addEventListener('television-knob', event => {
  const { value, first } = event.detail;
  if (!Number.isFinite(value) || value < 0 || value > 100) return;
  const now = performance.now();
  $('tuning').value = value;
  if (first && analog) {
    analog.motion.value = value;
    analog.motion.speed = 0;
    analog.motion.energy = 0;
    analog.motion.begin(now);
  } else analog?.motion.move(value, now);
  mix();
});
