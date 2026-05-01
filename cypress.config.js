const { defineConfig } = require("cypress");
const getCompareSnapshotsPlugin = require("cypress-image-diff-js/plugin");

module.exports = defineConfig({
  e2e: {
    setupNodeEvents(on, config) {
      return getCompareSnapshotsPlugin(on, config);
    },
    baseUrl: "http://127.0.0.1:8080",
    video: false,
    screenshotOnRunFailure: true,
    reporter: "mochawesome",
    reporterOptions: {
      reportDir: "cypress/reports",
      overwrite: false,
      html: true,
      json: true,
      timestamp: "mmddyyyy_HHMMss",
      charts: true,
      reportTitle: "UI Audit Test Raporu",
      reportPageTitle: "UI Audit Test Raporu"
    },
    env: {
      // updateSnapshots=true ile npx cypress run çalıştırılırsa baseline güncellenir
      updateSnapshots: false,
      failSilently: false
    }
  },
});
