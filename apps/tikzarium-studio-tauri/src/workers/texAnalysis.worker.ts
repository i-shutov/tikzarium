/// <reference lib="webworker" />
import {
  runTexAnalysisPayload,
  type TexAnalysisWorkerRequest,
} from '../domain/texAnalysisWorkerClient';

self.onmessage = (ev: MessageEvent<TexAnalysisWorkerRequest>) => {
  const res = runTexAnalysisPayload(ev.data);
  self.postMessage(res);
};
