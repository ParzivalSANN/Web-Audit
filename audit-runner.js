#!/usr/bin/env node
/**
 * 🤖 UI Audit — Otonom Test Koşucusu (Unified Runner)
 * 
 * Algoritma:
 *   0. Cypress kurulu mu? → Değilse geçici kur, sonunda kaldır
 *   1. Faz 2: Fonksiyonel testleri çalıştır
 *      ✅ Yeşil → Faz 3'e geç
 *      ❌ Kırmızı → Self-Healing raporu üret ve dur
 *   2. Faz 3: Görsel regresyon testlerini çalıştır
 *   3. HTML Raporu oluştur ve tarayıcıda aç
 *   4. Geçici kurulmuşsa Cypress'i kaldır
 */

const { execSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const REPORTS_DIR = path.join(__dirname, 'cypress', 'reports');
const REPORT_MERGE = path.join(REPORTS_DIR, 'merged.json');
const REPORT_HTML = path.join(REPORTS_DIR, 'merged.html');

const GREEN  = '\x1b[32m';
const RED    = '\x1b[31m';
const YELLOW = '\x1b[33m';
const CYAN   = '\x1b[36m';
const BOLD   = '\x1b[1m';
const RESET  = '\x1b[0m';

const UPDATE_SNAPSHOTS = process.argv.includes('--update-snapshots');

function log(emoji, color, msg) {
  console.log(`${color}${BOLD}${emoji}  ${msg}${RESET}`);
}

// ─────────────────────────────────────────────────────────────
//  CYPRESS AUTO-INSTALL / UNINSTALL
// ─────────────────────────────────────────────────────────────

function isCypressInstalled() {
  const localBin = path.join(__dirname, 'node_modules', '.bin', 'cypress');
  const localBinCmd = localBin + '.cmd'; // Windows
  if (fs.existsSync(localBin) || fs.existsSync(localBinCmd)) return true;
  // Global kontrol
  try {
    execSync('cypress --version', { stdio: 'pipe' });
    return true;
  } catch (_) {}
  return false;
}

function isPackageInstalled(pkgName) {
  const pkgPath = path.join(__dirname, 'node_modules', pkgName);
  return fs.existsSync(pkgPath);
}

let CYPRESS_WAS_TEMP = false;
let IMAGE_DIFF_WAS_TEMP = false;
let MOCHAWESOME_WAS_TEMP = false;

function ensureDependencies() {
  const missingPkgs = [];

  if (!isCypressInstalled()) {
    CYPRESS_WAS_TEMP = true;
    missingPkgs.push('cypress');
  }
  if (!isPackageInstalled('cypress-image-diff-js')) {
    IMAGE_DIFF_WAS_TEMP = true;
    missingPkgs.push('cypress-image-diff-js');
  }
  if (!isPackageInstalled('mochawesome')) {
    MOCHAWESOME_WAS_TEMP = true;
    missingPkgs.push('mochawesome', 'mochawesome-merge', 'mochawesome-report-generator');
  }

  if (missingPkgs.length > 0) {
    log('📦', YELLOW, `Cypress bulunamadı — Geçici olarak kuruluyor: ${missingPkgs.join(', ')}`);
    log('⏳', YELLOW, 'Bu işlem birkaç dakika sürebilir...');
    try {
      execSync(`npm install -D ${missingPkgs.join(' ')}`, {
        cwd: __dirname,
        stdio: 'inherit'
      });
      log('✅', GREEN, 'Bağımlılıklar başarıyla kuruldu.');
    } catch (err) {
      log('❌', RED, 'Kurulum başarısız: ' + err.message);
      process.exit(1);
    }
  }
}

function cleanupDependencies() {
  const toRemove = [];
  if (CYPRESS_WAS_TEMP)    toRemove.push('cypress');
  if (IMAGE_DIFF_WAS_TEMP) toRemove.push('cypress-image-diff-js');
  if (MOCHAWESOME_WAS_TEMP) toRemove.push('mochawesome', 'mochawesome-merge', 'mochawesome-report-generator');

  if (toRemove.length === 0) return;

  log('🧹', CYAN, `Geçici bağımlılıklar kaldırılıyor: ${toRemove.join(', ')}`);
  try {
    execSync(`npm uninstall ${toRemove.join(' ')}`, {
      cwd: __dirname,
      stdio: 'inherit'
    });
    log('✅', GREEN, 'Geçici bağımlılıklar temizlendi.');
  } catch (err) {
    log('⚠️', YELLOW, 'Temizleme sırasında hata: ' + err.message);
  }
}

// ─────────────────────────────────────────────────────────────
//  CYPRESS ÇALIŞTIR
// ─────────────────────────────────────────────────────────────

function runCypress(spec, extraEnv = '') {
  const envFlag = extraEnv ? `--env ${extraEnv}` : '';
  const cmd = `npx cypress run --spec "${spec}" ${envFlag} --reporter mochawesome --reporter-options "reportDir=cypress/reports,overwrite=false,html=false,json=true"`;
  
  const result = spawnSync(cmd, {
    shell: true,
    cwd: __dirname,
    stdio: 'inherit'
  });
  
  return result.status === 0;
}

// ─────────────────────────────────────────────────────────────
//  RAPOR
// ─────────────────────────────────────────────────────────────

function mergeAndOpenReport() {
  log('📊', CYAN, 'HTML Raporu oluşturuluyor...');
  try {
    execSync(`npx mochawesome-merge "${REPORTS_DIR}/*.json" -o "${REPORT_MERGE}"`, {
      cwd: __dirname, stdio: 'inherit'
    });
    execSync(`npx marge "${REPORT_MERGE}" --reportDir "${REPORTS_DIR}" --reportFilename merged --reportTitle "UI Audit Test Raporu" --charts true`, {
      cwd: __dirname, stdio: 'inherit'
    });
    log('✅', GREEN, `Rapor hazır: ${REPORT_HTML}`);
    try {
      execSync(`start "" "${REPORT_HTML}"`, { shell: true });
    } catch (_) {
      log('ℹ️', YELLOW, `Raporu manuel aç: ${REPORT_HTML}`);
    }
  } catch (err) {
    log('⚠️', YELLOW, 'Rapor birleştirme hatası: ' + err.message);
  }
}

function selfHealingReport(phase) {
  console.log(`
${RED}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}
${RED}${BOLD}  🔴 SELF-HEALING RAPORU — ${phase} BAŞARISIZ${RESET}
${RED}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}

${YELLOW}  ❌ Olası sebepler:${RESET}
     1. CSS/HTML değişikliği yanlış selector'a uygulandı
     2. Başka bir CSS kuralı yeni stili eziyor
     3. Sunucu çalışmıyor (http://127.0.0.1:8080)
     4. Element DOM'dan kaldırılmış veya selector değişmiş

${CYAN}  🔧 Self-Correction Direktifi:${RESET}
     → cypress/screenshots/ klasörüne bak
     → Başarısız assertion'ı terminalde oku
     → Kodu düzelt → ${BOLD}npm run audit:verify${RESET}

${RED}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}
`);
}

// ─────────────────────────────────────────────────────────────
//  ANA AKIŞ
// ─────────────────────────────────────────────────────────────

console.log(`
${CYAN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  🤖  UI Audit — Otonom Test Koşucusu
  ${UPDATE_SNAPSHOTS ? '⚡ MOD: Snapshot Güncelleme' : '🔍 MOD: Doğrulama (Verification)'}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}
`);

// 0. Cypress kurulu mu kontrolü
ensureDependencies();

// Rapor klasörünü temizle
if (fs.existsSync(REPORTS_DIR)) {
  fs.readdirSync(REPORTS_DIR)
    .filter(f => f.endsWith('.json') || f.endsWith('.html'))
    .forEach(f => fs.unlinkSync(path.join(REPORTS_DIR, f)));
}
fs.mkdirSync(REPORTS_DIR, { recursive: true });

// 1. FAZ 2: Fonksiyonel Testler
log('🔵', CYAN, 'FAZ 2 BAŞLIYOR — Fonksiyonel Doğrulama Testleri...');
console.log('');

const functionalPassed = runCypress('cypress/e2e/audit-functional.cy.js');

if (!functionalPassed) {
  selfHealingReport('FAZ 2 (FONKSİYONEL TEST)');
  mergeAndOpenReport();
  cleanupDependencies();
  process.exit(1);
}

log('✅', GREEN, 'FAZ 2 TAMAMLANDI — Tüm fonksiyonel testler yeşil!');
console.log('');

// 2. FAZ 3: Görsel Regresyon Testleri
log('🟣', CYAN, 'FAZ 3 BAŞLIYOR — Görsel Regresyon Testleri...');
console.log('');

const visualEnv = UPDATE_SNAPSHOTS ? 'updateSnapshots=true' : '';
const visualPassed = runCypress('cypress/e2e/audit-visual.cy.js', visualEnv);

if (!visualPassed) {
  if (!UPDATE_SNAPSHOTS) {
    log('💡', YELLOW, 'Görsel fark bulundu! Kasıtlıysa baseline güncelle:');
    log('   ', YELLOW, 'npm run audit:update-snapshots');
  }
  selfHealingReport('FAZ 3 (GÖRSEL TEST)');
  mergeAndOpenReport();
  cleanupDependencies();
  process.exit(1);
}

log('✅', GREEN, 'FAZ 3 TAMAMLANDI — Tüm görsel testler geçti!');
console.log('');

// 3. Rapor
mergeAndOpenReport();

// 4. Geçici kurulmuşsa kaldır
cleanupDependencies();

console.log(`
${GREEN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  ✅  TÜM FAZLAR BAŞARIYLA TAMAMLANDI!
  📊  HTML rapor tarayıcıda açıldı.
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}
`);
