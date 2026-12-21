# Plano de resposta a incidentes de segurança

> Roteiro técnico-operacional. **Validar com o encarregado e o jurídico.** O sistema registra, calcula prazos e alerta; **não envia nada à ANPD nem aos titulares automaticamente.**

## 1. Papéis
Responsável de segurança (coordena); encarregado/DPO (decide comunicações); jurídico; desenvolvedor de plantão (contenção técnica). Preencher nomes e contatos reais antes do uso: ____________.

## 2. Detecção
Fontes: alertas `security.*` (novo dispositivo, troca de senha/MFA, mudança de permissões, exportação volumosa, rajada de 403), trilha de auditoria, relato de cliente/titular, CI/Dependabot, aviso de fornecedor, varredura de segredos.

## 3. Classificação
| Gravidade | Critério | Exemplo |
|---|---|---|
| Crítica | Dados sensíveis/em larga escala expostos ou controle administrativo comprometido | Vazamento de prontuários; conta de plataforma tomada |
| Alta | Acesso indevido confirmado a dados pessoais de uma organização | IDOR explorado |
| Média | Tentativa bem-sucedida sem acesso a dados, ou exposição de baixo risco | Segredo de teste vazado |
| Baixa | Tentativa bloqueada | Brute force contido |

## 4. Fluxo
1. **Registrar** em *Incidentes e titulares* (protocolo `INC-…`, data/hora de conhecimento = relógio do prazo).
2. **Conter**: revogar sessões (`revoke-others`/admin), rotacionar segredos (`DATA_KEY` via `DATA_KEY_PREVIOUS`, tokens de integração, `RESEND_API_KEY`), desativar conta/integração, bloquear IP no Cloudflare, reverter deploy (ver rollback em SECURITY.md).
3. **Preservar evidências**: exportar auditoria (CSV/PDF), não editar registros (imutáveis), guardar logs do Cloudflare (retenção limitada: exportar logo).
4. **Investigar**: quais dados, quantos titulares, quais organizações, causa raiz, período.
5. **Avaliar comunicação** (ver §5) — **sem esperar o fim da investigação** se já houver elementos suficientes.
6. **Recuperar** e **prevenir recorrência** (teste de regressão em `test/`, correção da causa raiz, atualização da matriz/Política).
7. **Documentar** a lição aprendida na linha do tempo do incidente. Registros: mínimo 5 anos.

## 5. Comunicação à ANPD e aos titulares
Se o incidente puder acarretar **risco ou dano relevante** aos titulares, comunicar à ANPD e aos titulares em até **3 dias úteis** do conhecimento (Res. CD/ANPD nº 15/2024; verificar regras específicas e a regulamentação vigente na data). A tela marca “pode acarretar risco ou dano relevante” e calcula o prazo (fins de semana não contam; **feriados não são considerados** — conferir manualmente). Quando a organização cliente é a controladora dos dados afetados, a Plataforma (operadora) deve **avisar a controladora imediatamente** para que ela cumpra seu dever. Após o envio feito por pessoa autorizada, usar “Registrar que a ANPD foi comunicada”.

### Checklist
- [ ] Conhecimento registrado (data/hora)
- [ ] Natureza e categorias de dados / titulares afetados e quantidade estimada
- [ ] Medidas técnicas e de segurança adotadas
- [ ] Riscos e consequências prováveis
- [ ] Motivos de eventual atraso
- [ ] Medidas de reversão/mitigação
- [ ] Controladoras (organizações) afetadas avisadas
- [ ] Encarregado/jurídico validou os textos
- [ ] Comunicação à ANPD enviada e registrada
- [ ] Titulares comunicados, em linguagem clara, e registrado

### Modelo — comunicação ao titular (rascunho)
> Assunto: Comunicado de segurança sobre seus dados
> Identificamos em [data] um incidente de segurança que [descrição simples]. Foram afetados: [tipos de dados]. Os riscos possíveis são: [..]. Já tomamos as medidas: [..]. Recomendamos que você: [trocar a senha / desconfiar de contatos suspeitos]. Contato do encarregado: [nome, e-mail]. Pedimos desculpas e continuamos à disposição.

### Modelo — comunicação à ANPD (campos a reunir)
Identificação do controlador e do encarregado; descrição da natureza e categorias de dados; número de titulares; medidas técnicas; riscos; motivos do atraso (se houver); medidas de mitigação; data do conhecimento e da ocorrência.

## 6. Simulado
Semestralmente: abrir um incidente fictício, percorrer o checklist e medir o tempo até a decisão de comunicação.
