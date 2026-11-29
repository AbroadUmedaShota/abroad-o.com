import manifest from '../.next-hp/release.json';
import { createSiteRouter } from './routing.mjs';

const route = createSiteRouter(manifest);

export default {
  fetch(request, env) {
    return route(request, (asset) => env.ASSETS.fetch(asset));
  },
};
