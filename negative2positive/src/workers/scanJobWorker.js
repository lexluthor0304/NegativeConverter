import './isolationProbe.js';
import { createScanJob } from '../analysis/scanJob.js';

const run = createScanJob();
self.onmessage = ({ data }) => {
  try {
    const value = run(data);
    self.postMessage({ value }, value?.data ? [value.data.buffer] : []);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
