# Conferência do briefing (26 seções) — estado em 2026-12-22
Legenda: ✅ implementado e testado · 🟡 parcial · ⛔ pendente/externo. Detalhes em STATUS.md, TEST_REPORT.md, INTEGRATIONS.md e AUDITORIA_SEGURANCA.md.

| # | Seção | Situação | Observação honesta |
|---|---|---|---|
| 1 | Missão | ✅ | MVP funcional, sem dados nutricionais ou preços inventados |
| 2 | Pesquisa de mercado | ✅ | `COMPETITIVE_ANALYSIS.md` |
| 3 | Arquitetura | ✅ | Workers + D1 + Hono + React; `ARCHITECTURE.md` |
| 4 | Identidade visual/UX | 🟡 | Interface responsiva validada em Chromium/mobile; sem auditoria formal de acessibilidade (WCAG) |
| 5 | Núcleo comum | ✅ | Multi-org/unidade, RBAC, auditoria, agenda, documentos |
| 6 | Alimentos e ingredientes | ✅ | Sem base embutida (TACO/USDA): o cliente importa com fonte e licença |
| 7 | Receitas e fichas técnicas | ✅ | Custo, nutrição, versões, aprovação |
| 8 | Perfis de orçamento | ✅ | |
| 9 | Nutrição esportiva | ✅ | Antidopagem por regras cadastradas, não substitui lista oficial |
| 10 | Clínica/hospitalar | ✅ | Motor de conflitos; decisão clínica é do profissional |
| 11 | UAN | ✅ | FEFO, compras, produção, dimensionamento, previsão estatística |
| 12 | Restaurantes | ✅ | |
| 13 | Hotéis | ✅ | |
| 14 | Resorts | 🟡 | Coberto pelos módulos de hotel/banquete; sem recursos específicos de resort (ex.: all-inclusive complexo) |
| 15 | Segurança alimentar/qualidade | ✅ | Checklists, temperatura, NC e ações corretivas |
| 16 | Cardápios e publicação | ✅ | Link público, agendamento, versões |
| 17 | Indicadores e relatórios | 🟡 | KPIs e exportações CSV; gráficos avançados pendentes; PDF por impressão do navegador |
| 18 | Inteligência artificial | 🟡 | Determinística (regras + estatística); sem LLM |
| 19 | Portal paciente/cliente | ✅ | |
| 20 | Agenda e notificações | 🟡 | Notificações internas; e-mail só com `RESEND_API_KEY` |
| 21 | Documentos e exportações | 🟡 | Documentos em D1 (~1 MB), sem R2 |
| 22 | Segurança, LGPD, auditoria | 🟡 | Implementado e testado (ver AUDITORIA_SEGURANCA.md); minutas legais exigem revisão jurídica; sem pentest externo |
| 23 | Modelo comercial SaaS | 🟡 | Planos e limites existem; **não há cobrança, assinatura, cancelamento nem arrependimento** |
| 24 | Testes e aceite | 🟡 | 116 testes + 30 E2E (chromium/mobile-chrome) aprovados; sem testes de carga; firefox/webkit só na CI; restauração de backup não comprovada localmente |
| 25 | Ordem de implementação | ✅ | Seguida |
| 26 | Entrega final | 🟡 | Docs, Docker e CI prontos; **deploy Cloudflare depende dos segredos do GitHub**; migração Supabase aguarda conta do cliente |
