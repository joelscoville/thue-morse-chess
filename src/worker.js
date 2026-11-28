import { replies } from './jobs.js';

self.onmessage = (e) => {
  for (const reply of replies(e.data)) self.postMessage(reply);
  self.close();
};
