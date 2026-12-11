/* CH1 occupies most of the dial; the hidden channel is a narrow station. */
(function (root) {
  const CH1_AUDIO_FLOOR = 0.5;
  function weights(value) {
    const x = Math.max(0, Math.min(100, Number(value) || 0));
    const smooth = t => t * t * (3 - 2 * t);
    if (x <= 55) return [1, 0, 0];
    if (x < 62) {
      const t = smooth((x - 55) / 7);
      return [1 - t, t, 0];
    }
    if (x <= 63) return [0, 1, 0];
    if (x < 70) {
      const t = smooth((x - 63) / 7);
      return [0, 1 - t, t];
    }
    return [0, 0, 1];
  }
  // Audio is independent of visual opacity. Normalized total gain avoids boosting the mix.
  function audioWeights(w) {
    const rest = 1 - CH1_AUDIO_FLOOR;
    return [CH1_AUDIO_FLOOR + rest * w[0], rest * w[1], rest * w[2]];
  }
  function layerOpacity(w) {
    return [1, w[0] + w[1] > 0 ? w[1] / (w[0] + w[1]) : 0, w[2]];
  }
  const api = { weights, audioWeights, layerOpacity };
  if (typeof module !== 'undefined') module.exports = api;
  else root.SignalMix = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
