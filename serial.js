/* USB serial input: POT:<12-bit integer> followed by newline, 115200 baud. */
(function (root) {
  class LineParser {
    constructor() {
      this.pending = '';
      this.dropping = false;
    }
    push(text) {
      const values = [];
      for (const c of text) {
        if (c === '\n') {
          if (!this.dropping) {
            const match = /^POT:(\d{1,4})\r?$/.exec(this.pending);
            if (match && Number(match[1]) <= 4095) values.push(Number(match[1]));
          }
          this.pending = '';
          this.dropping = false;
        } else if (!this.dropping) {
          this.pending += c;
          if (this.pending.length > 32) {
            this.pending = '';
            this.dropping = true;
          }
        }
      }
      return values;
    }
  }
  // Reject isolated spikes, smooth small noise, and hold a true stationary output.
  // 8 ADC counts is about 0.20 of the 0–100 dial, below the 1-point hidden core.
  class KnobFilter {
    constructor() {
      this.samples = [];
      this.filtered = null;
      this.output = null;
    }
    update(raw, reset = false) {
      if (reset || this.filtered === null) {
        this.samples = [raw, raw, raw];
        this.filtered = raw;
        this.output = raw;
        return raw;
      }
      this.samples.push(raw);
      if (this.samples.length > 3) this.samples.shift();
      const median = [...this.samples].sort((a, b) => a - b)[1];
      const alpha = Math.abs(median - this.filtered) > 40 ? 0.85 : 0.45;
      this.filtered += alpha * (median - this.filtered);
      let candidate = Math.round(this.filtered);
      if (candidate <= 8) candidate = 0;
      if (candidate >= 4087) candidate = 4095;
      if (Math.abs(candidate - this.output) >= 8 || candidate === 0 || candidate === 4095)
        this.output = candidate;
      return this.output;
    }
  }
  function mount() {
    const button = document.getElementById('serialConnect');
    const status = document.getElementById('serialStatus');
    const slider = document.getElementById('tuning');
    const report = text => {
      status.textContent = /failed|interrupted|No knob data|Use Chrome/i.test(text) ? text : '';
    };
    if (!root.isSecureContext || !navigator.serial) {
      button.disabled = true;
      report(
        'Use Chrome or Edge on your Mac to connect the knob. Mouse tuning is still available.'
      );
      return;
    }
    let port = null,
      reader = null,
      readTask = null,
      timer = null;
    let connecting = false,
      stopping = false,
      received = false,
      lastData = 0,
      lastUI = 0;
    async function readLoop(selectedPort) {
      const parser = new LineParser(),
        decoder = new TextDecoder(),
        filter = new KnobFilter();
      try {
        reader = selectedPort.readable.getReader();
        while (!stopping) {
          const { value, done } = await reader.read();
          if (done) break;
          const values = parser.push(decoder.decode(value, { stream: true }));
          if (!values.length) continue;
          // If delivery was batched, use the newest sample instead of replaying a backlog.
          const raw = values[values.length - 1];
          const now = performance.now();
          const first = !received || now - lastData > 500;
          received = true;
          lastData = now;
          slider.disabled = true;
          const stableRaw = filter.update(raw, first);
          const tuning = Math.round((stableRaw / 4095) * 1000) / 10;
          root.dispatchEvent(
            new CustomEvent('television-knob', { detail: { value: tuning, first } })
          );
          if (now - lastUI > 150 || first) {
            report(`Knob connected · Position ${tuning.toFixed(1)} / 100 · Raw A7 ${raw}`);
            lastUI = now;
          }
        }
        if (!stopping) report('Knob connection ended. Mouse tuning is available.');
      } catch (error) {
        if (!stopping)
          report(`Knob connection interrupted. Mouse tuning is available. ${error.message}`);
      } finally {
        if (reader) {
          reader.releaseLock();
          reader = null;
        }
        clearInterval(timer);
        timer = null;
        try {
          await selectedPort.close();
        } catch (_) {
          /* Already removed or closed. */
        }
        port = null;
        received = false;
        slider.disabled = false;
        button.textContent = 'Connect knob';
        button.disabled = false;
      }
    }
    button.onclick = async () => {
      if (connecting || stopping) return;
      if (port) {
        stopping = true;
        button.disabled = true;
        try {
          if (reader) await reader.cancel();
          if (readTask) await readTask;
          report('Knob disconnected. Mouse tuning is available.');
        } catch (error) {
          report(`Disconnect: ${error.message}`);
        } finally {
          stopping = false;
          button.disabled = false;
        }
        return;
      }
      connecting = true;
      button.disabled = true;
      let selectedPort;
      try {
        selectedPort = await navigator.serial.requestPort();
        await selectedPort.open({ baudRate: 115200, bufferSize: 1024 });
        port = selectedPort;
        received = false;
        lastData = performance.now();
        lastUI = 0;
        report('Serial port open; waiting for POT data.');
        button.textContent = 'Disconnect knob';
        timer = setInterval(() => {
          if (performance.now() - lastData > 2000) {
            received = false;
            slider.disabled = false;
            report(
              'No knob data. Check the Arduino sketch and close the IDE Serial Monitor. Mouse tuning is available.'
            );
          }
        }, 500);
        readTask = readLoop(selectedPort);
      } catch (error) {
        if (selectedPort && !port) {
          try {
            await selectedPort.close();
          } catch (_) {}
        }
        report(
          error.name === 'NotFoundError'
            ? 'No device selected. Mouse tuning is available.'
            : `Connection failed: ${error.message}. Close the Serial Monitor and try again.`
        );
      } finally {
        connecting = false;
        button.disabled = false;
      }
    };
    report('Connect the knob after uploading the Arduino sketch.');
  }
  if (typeof module !== 'undefined') module.exports = { LineParser, KnobFilter };
  else mount();
})(typeof globalThis !== 'undefined' ? globalThis : this);
