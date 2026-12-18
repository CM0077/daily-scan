import { WorkerEntrypoint } from 'cloudflare:workers';
import { hybridDispatch } from './worker.mjs';
export { default } from './worker.mjs';

export class HybridDispatch extends WorkerEntrypoint {
  fetch(req) { return hybridDispatch(req, this.env); }
}
