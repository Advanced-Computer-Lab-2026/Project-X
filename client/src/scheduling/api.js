// Data access for the normal-student scheduling screens goes through this file.
// It reuses the shared client so the signed-in student's token is sent the same way as everywhere else.
import { api } from '../api.js';

// FR49: the server works out which student is asking from the token; only the term is sent.
export const getMyProcessedSchedule = async (termId, signal) => {
  // The shared client already unwraps the server's { success, data } envelope.
  const { data } = await api.get(`/scheduling/my/processed-schedule?termId=${encodeURIComponent(termId)}`, { signal });
  return data;
};
