describe('Faz 3 — Görsel Regresyon Testleri (Visual Regression)', () => {
  
  before(() => {
    // Cypress'in sayfayı tam yüklemesi için site ayakta mı kontrolü
    cy.request('http://127.0.0.1:8080').its('status').should('eq', 200);
  });

  it('Hero Section — animasyonlu arka plan görsel olarak doğrulanmalı', () => {
    cy.visit('/');
    // UX Audit paneli varsa gizle (temiz ekran görüntüsü için)
    cy.get('body').then($body => {
      if ($body.find('#__ux_audit_host__').length) {
        cy.get('#__ux_audit_host__').invoke('css', 'display', 'none');
      }
    });
    cy.get('main.hero-section').should('be.visible');
    cy.get('main.hero-section').compareSnapshot('hero-section', 0.15);
  });

  it('CTA Butonu — kırmızı ve keskin köşeli görünüm doğrulanmalı', () => {
    cy.visit('/');
    cy.get('body').then($body => {
      if ($body.find('#__ux_audit_host__').length) {
        cy.get('#__ux_audit_host__').invoke('css', 'display', 'none');
      }
    });
    cy.get('.cta-btn').should('be.visible');
    cy.get('.cta-btn').compareSnapshot('cta-button-red', 0.05);
  });

  it('Navbar — yapı ve görünüm doğrulanmalı', () => {
    cy.visit('/');
    cy.get('body').then($body => {
      if ($body.find('#__ux_audit_host__').length) {
        cy.get('#__ux_audit_host__').invoke('css', 'display', 'none');
      }
    });
    cy.get('.navbar').should('be.visible');
    cy.get('.navbar').compareSnapshot('navbar', 0.05);
  });
});
