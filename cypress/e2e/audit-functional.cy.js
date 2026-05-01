describe('UI Audit — Fonksiyonel Doğrulama', () => {
  beforeEach(() => { cy.visit('http://127.0.0.1:8080'); });

  it('Görev 1 — Bu alana bir adet daha card ekleyelim.', () => {
    cy.get('main.hero-section > div.features-grid:nth-of-type(2)').should('exist').and('be.visible');
    // features-grid içinde en az 6 adet feature-card olmalı (yeni card eklendi)
    cy.get('main.hero-section > div.features-grid:nth-of-type(2) > div.feature-card')
      .should('have.length.gte', 6);
    // Yeni eklenen card görünür olmalı ve içeriği doğru olmalı
    cy.get('main.hero-section > div.features-grid:nth-of-type(2) > div.feature-card')
      .last()
      .should('be.visible')
      .within(() => {
        cy.get('h3').should('exist');
        cy.get('p').should('exist');
        cy.get('.feature-icon').should('exist');
      });
  });

  it('Görev 2 — navbar kısmında renk değişikliğine gidelim', () => {
    cy.get('header.navbar').should('exist').and('be.visible');
    // Navbar artık koyu indigo/mor gradient'e sahip olmalı (beyaz değil)
    cy.get('header.navbar').should(($el) => {
      const bg = window.getComputedStyle($el[0]).background || window.getComputedStyle($el[0]).backgroundImage;
      // gradient içerdiğini doğrula
      expect(bg).to.include('gradient');
    });
    // Logo rengi açık lavanta olmalı (#c7d2fe) — dark navbar ile kontrast
    cy.get('header.navbar .logo').should('have.css', 'color', 'rgb(199, 210, 254)');
  });

  it('Görev 3 — Footera bir kim yaptı adı altında -berkay aşıkoğlu yazısı ekle', () => {
    cy.get('footer.site-footer').should('exist').and('be.visible');
    // "Kim Yaptı" başlığı mevcut olmalı
    cy.get('footer.site-footer .footer-credit')
      .should('exist')
      .and('be.visible')
      .and('contain.text', 'Kim Yaptı');
    // berkay aşıkoğlu yazısı mevcut olmalı
    cy.get('footer.site-footer .footer-name')
      .should('exist')
      .and('be.visible')
      .and('contain.text', 'berkay aşıkoğlu');
  });

});
