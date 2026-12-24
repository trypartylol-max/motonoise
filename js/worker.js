import { analyze } from './analysis.js';
self.onmessage = ({ data }) => {
  try {
    const result = analyze(data);
    const transfer = [result.spectrogram?.data.buffer, result.isolated?.buffer].filter(Boolean);
    self.postMessage({ result }, transfer);
  } catch (e) { self.postMessage({ error: String(e?.message || e) }); }
};
