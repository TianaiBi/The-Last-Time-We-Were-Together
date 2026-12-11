/* Fullscreen only the existing screen: video clocks and serial input keep running. */
(() => {
  const screen = document.querySelector('.screen');
  const button = document.getElementById('exhibition');
  const info = document.getElementById('exhibitionStatus');
  const slider = document.getElementById('tuning');
  let requested = false,
    enteredWithKnob = false,
    active = false;
  const current = () => active || document.fullscreenElement === screen;
  const clear = () => {
    active = false;
    screen.classList.remove('exhibition-active');
    button.textContent = 'Fullscreen';
    button.setAttribute('aria-pressed', 'false');
  };
  async function leave(message) {
    if (message) info.textContent = /error|interrupted/i.test(message) ? message : '';
    if (current()) {
      try {
        await document.exitFullscreen();
        clear();
      } catch (_) {
        info.textContent = 'Press Esc to exit fullscreen.';
      }
    }
  }
  button.onclick = async () => {
    if (requested) return;
    if (current()) {
      await leave();
      return;
    }
    if (!running || busy || failed) {
      info.textContent = '';
      return;
    }
    requested = true;
    button.disabled = true;
    enteredWithKnob = slider.disabled;
    screen.classList.add('exhibition-active');
    try {
      // Must be invoked directly from the button's click gesture.
      await screen.requestFullscreen({ navigationUI: 'hide' });
      active = true;
      info.textContent = '';
    } catch (error) {
      clear();
      info.textContent = `Fullscreen request denied: ${error.message}. Click Fullscreen to retry.`;
    } finally {
      requested = false;
      button.disabled = false;
    }
  };
  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement !== screen) clear();
    button.textContent = current() ? 'Exit fullscreen' : 'Fullscreen';
    button.setAttribute('aria-pressed', String(current()));
    if (!current()) {
      if (!/failed|interrupted|error|denied/i.test(info.textContent)) info.textContent = '';
      button.focus({ preventScroll: true });
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && current()) leave('Presentation ended.');
  });
  // The operator needs visible controls if playback or physical input stops.
  window.addEventListener('television-stopped', () =>
    leave('Playback paused or encountered an error. Returned to the controls.')
  );
  new MutationObserver(() => {
    if (current() && enteredWithKnob && !slider.disabled) {
      leave('Knob connection interrupted. Reconnect from the controls.');
    }
  }).observe(slider, { attributes: true, attributeFilter: ['disabled'] });
  if (!screen.requestFullscreen || document.fullscreenEnabled === false) {
    button.disabled = true;
    info.textContent = 'Fullscreen is unavailable. Open the local URL in Chrome or Edge.';
  }
})();
