/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-aeb6ecaf'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "d31e0ff4e5393042df30880fa63f207f"
  }, {
    "url": "pwa-512x512.png",
    "revision": "42ddf2f8bb846308a62b28cf43feaf4c"
  }, {
    "url": "pwa-192x192.png",
    "revision": "f44aa635824b24924888b91fa99542e6"
  }, {
    "url": "index.html",
    "revision": "b593844fcd819f095782bf04fd9af6ee"
  }, {
    "url": "favicon.png",
    "revision": "0a78d0a8fcd6874e681a57079834c859"
  }, {
    "url": "brand-mark.png",
    "revision": "2d4cebed1b3eb12257c1ebfab6e99ef5"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "9eccbf5bd2e217aadf5d029919edfc89"
  }, {
    "url": "fonts/outfit-700.woff2",
    "revision": "6a0674c3b77b4d6c7d0a423c59740655"
  }, {
    "url": "fonts/outfit-600.woff2",
    "revision": "778dd8bec372ecd5ecef5c36da616fc6"
  }, {
    "url": "fonts/outfit-500.woff2",
    "revision": "c5138e4c72ea458d9e4588259d8b0895"
  }, {
    "url": "fonts/outfit-400.woff2",
    "revision": "23191c444b9e40528bdfc989d29560ea"
  }, {
    "url": "assets/workbox-window.prod.es5-Bd17z0YL.js",
    "revision": null
  }, {
    "url": "assets/index-CVHQvsM_.js",
    "revision": null
  }, {
    "url": "assets/index-CEwGFeTG.css",
    "revision": null
  }, {
    "url": "assets/aistudio/image_fbbad367.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_f8c7cdb1.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_ba83ceb6.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_b7a663cd.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_61b5df74.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_2dec882a.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_2c0fb632.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_058b1829.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261202-172653_a6328611.png",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "9eccbf5bd2e217aadf5d029919edfc89"
  }, {
    "url": "brand-mark.png",
    "revision": "2d4cebed1b3eb12257c1ebfab6e99ef5"
  }, {
    "url": "favicon.png",
    "revision": "0a78d0a8fcd6874e681a57079834c859"
  }, {
    "url": "pwa-192x192.png",
    "revision": "f44aa635824b24924888b91fa99542e6"
  }, {
    "url": "pwa-512x512.png",
    "revision": "42ddf2f8bb846308a62b28cf43feaf4c"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "d31e0ff4e5393042df30880fa63f207f"
  }, {
    "url": "manifest.webmanifest",
    "revision": "57ae93b4cb14b737ac3ac0e1763b14fa"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//]
  }));
  workbox.registerRoute(({
    url
  }) => url.pathname.startsWith("/api/"), new workbox.NetworkOnly(), 'GET');

}));
