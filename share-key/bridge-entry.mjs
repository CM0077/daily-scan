import { WorkerEntrypoint } from 'cloudflare:workers';
import { coordinatorRequest } from './private-worker.mjs';
export { default } from './private-worker.mjs';

export class CoordinatorBridge extends WorkerEntrypoint {
  fetch(req) { return coordinatorRequest(req, this.env); }
}
