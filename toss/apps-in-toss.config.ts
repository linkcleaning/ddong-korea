import { defineConfig } from "@apps-in-toss/web-framework/config";

export default defineConfig({
  appName: "jangsil",
  permissions: [
    { name: "geolocation", access: "access" },
    { name: "photos", access: "read" },
    { name: "camera", access: "access" },
  ],
  navigationBar: { withBackButton: true, withHomeButton: false, withTitle: true, theme: "light" },
  webView: { bounces: false, pullToRefreshEnabled: false },
  webBundleDir: "dist",
});
