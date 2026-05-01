<p align="center">
  <img src="docs/images/banner.png" alt="Web Audit Banner" width="100%"/>
</p>

<h1 align="center">🤖 Web Audit</h1>
<h3 align="center">Autonomous UI QA & AI Agent Feedback System</h3>

<p align="center">
  <img src="https://img.shields.io/badge/Cypress-15.x-04C38E?style=for-the-badge&logo=cypress&logoColor=white"/>
  <img src="https://img.shields.io/badge/Node.js-22.x-339933?style=for-the-badge&logo=nodedotjs&logoColor=white"/>
  <img src="https://img.shields.io/badge/JavaScript-ES2022-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black"/>
  <img src="https://img.shields.io/badge/License-MIT-6366f1?style=for-the-badge"/>
</p>

<p align="center">
  <b>Kullanıcının UI geri bildirimini alır → AI ajana aktarır → Ajan kodu değiştirir → Cypress ile doğrular → Rapor sunar.</b><br/>
  <i>Tamamen otonom. İnsan eli değmez.</i>
</p>

---

## ✨ Ne Yapar?

Web Audit, bir QA mühendisinin veya son kullanıcının web sayfasındaki UI hatalarını işaretleyerek not almasına, bu notları AI ajanları için hazır bir görev dosyasına dönüştürmesine ve ajanın yaptığı değişiklikleri **Cypress ile otomatik olarak doğrulamasına** olanak tanıyan uçtan uca bir sistemdir.

---

## 🔄 Çalışma Akışı

<p align="center">
  <img src="docs/images/workflow.png" alt="Workflow Diagram" width="90%"/>
</p>

```
👤 Kullanıcı                    🤖 AI Ajan                      ✅ Cypress
─────────────                  ──────────────                  ──────────────
1. Sayfayı aç                  4. Export dosyasını oku         7. Faz 2: Fonksiyonel
2. Elementi işaretle     →     5. Kodu değiştir           →       test çalıştır
3. Not yaz & Export al         6. audit-functional.cy.js        8. Faz 3: Görsel
                                  dosyasını güncelle               regresyon testi
                                                                 9. HTML raporu sun
```

---

## 🚀 Hızlı Başlangıç

### Gereksinimler
- Node.js 18+
- npm

### Kurulum

```bash
git clone https://github.com/ParzivalSANN/Web-Audit.git
cd Web-Audit
npm install
```

### Çalıştırma

```bash
# Demo siteyi başlat
npm start
# → http://127.0.0.1:8080 adresinde açılır
```

Tarayıcıda sağ alt köşede **UX Audit paneli** görünecektir.

---

## 📖 Kullanım Kılavuzu

### 1. Element İşaretle

Paneldeki **"Eleman Seç"** butonuna basın. Sayfadaki herhangi bir elementin üzerine gelin ve tıklayın. Element otomatik olarak yakalanır.

### 2. Geri Bildirim Yaz

Seçilen element için değişiklik talebinizi yazın:
> *"Bu butonun arka planı kırmızı olmalı"*  
> *"Buraya bir kart daha ekleyelim"*  
> *"Tıklayınca açıklama metni çıksın"*

### 3. Export Al

**↓ Export** butonuna basın. Tek bir `.md` dosyası indirilir. Bu dosya:

| Bölüm | İçerik |
|-------|--------|
| Üst kısım | İnsan okunabilir rapor (selector, URL, screenshot, durum) |
| Alt kısım | `<details>` içinde **AI Agent Payload** (ajan için görev + test şablonu) |

### 4. Ajana Gönder

İndirilen dosyayı **Cursor / Claude / Devin** gibi bir AI ajana verin. Ajan dosyayı okur ve şunları yapar:

```
ADIM 1 → Kodu değiştir (CSS/HTML/JS)
ADIM 2 → cypress/e2e/audit-functional.cy.js dosyasını yeniden yaz
ADIM 3 → npm run audit:verify çalıştır
ADIM 4 → HTML raporu kullanıcıya sun
```

### 5. Sonuç

```bash
npm run audit:verify
```

Tarayıcınızda otomatik açılan HTML raporda her testin durumunu görün.

---

## 📦 npm Komutları

| Komut | Açıklama |
|-------|----------|
| `npm start` | Demo siteyi `http://127.0.0.1:8080` adresinde başlatır |
| `npm run audit:verify` | Faz 2 + Faz 3 testlerini çalıştırır, HTML raporu açar |
| `npm run audit:update-snapshots` | Kasıtlı tasarım değişikliği sonrası görsel baseline günceller |
| `npm run cypress:open` | Cypress görsel arayüzünü açar (testleri izlemek için) |

---

## 🏗️ Proje Yapısı

```
web-audit/
├── index.html                          # Demo SaaS landing page
├── style.css                           # Demo site stilleri
├── audit-runner.js                     # 🤖 Otonom test koşucusu
├── cypress.config.js                   # Cypress + Mochawesome yapılandırması
├── package.json
├── web-audit/
│   └── script.js                       # UX Audit aracı (panel + export motoru)
├── cypress/
│   ├── e2e/
│   │   ├── audit-functional.cy.js      # Faz 2: Fonksiyonel testler (ajan tarafından yazılır)
│   │   └── audit-visual.cy.js          # Faz 3: Görsel regresyon testleri
│   ├── reports/
│   │   └── merged.html                 # Son test koşusunun HTML raporu
│   └── support/
│       └── e2e.js                      # cypress-image-diff komutları
└── docs/
    └── images/                         # README görselleri
```

---

## 🧩 Faz Durumu

| Faz | Açıklama | Durum |
|-----|----------|-------|
| **Faz 1** | Element seçme, not alma, Unified Export (insan + ajan raporu) | ✅ Tamamlandı |
| **Faz 2** | Cypress fonksiyonel TDD testleri + Self-Healing raporu | ✅ Tamamlandı |
| **Faz 3** | Görsel regresyon (snapshot) + Mochawesome HTML raporu | ✅ Tamamlandı |
| **Faz 4** | Stabil `data-cy` selector mekanizması | 🔄 Devam ediyor |
| **Faz 5** | Vision AI / Image-to-Component | 📋 Planlandı |

---

## 🔬 Cypress Auto-Install

Hedef projede Cypress kurulu değilse `audit-runner.js` otomatik olarak:

1. `cypress`, `cypress-image-diff-js`, `mochawesome` paketlerini **geçici olarak** kurar
2. Testleri çalıştırır ve HTML raporu üretir
3. Testler bitince kurduğu paketleri **temizler**

Yani herhangi bir projeye sadece `audit-runner.js` dosyasını kopyalayıp çalıştırabilirsiniz.

---

## 🤝 Katkı

Pull request'ler memnuniyetle karşılanır. Büyük değişiklikler için önce bir issue açmanızı öneririz.

---

## 📄 Lisans

MIT © [berkay aşıkoğlu](https://github.com/ParzivalSANN)
