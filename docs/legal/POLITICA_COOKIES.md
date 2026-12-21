# Política de Cookies e Armazenamento Local

> **MINUTA — requer revisão jurídica antes da publicação.** Versão: 2026-12-15.1. Inventário conferido no código-fonte em 2026-12-15.

## 1. O que usamos hoje
| Nome | Tipo | Finalidade | Duração | Categoria |
|---|---|---|---|---|
| `nv_session` (HttpOnly, Secure, SameSite=Strict) | Cookie | Manter você autenticado | Até 12 horas ou logout | **Estritamente necessário** |
| `nv_token` | Armazenamento da sessão do navegador (`sessionStorage`) | Identificar sua sessão nas chamadas da API | Até fechar a aba/navegador | **Estritamente necessário** |
| `nv_cookie_prefs` | Armazenamento local (`localStorage`) | Lembrar a sua escolha neste aviso | Até você limpar os dados do navegador | **Estritamente necessário** (guarda a própria escolha) |

## 2. O que NÃO usamos
- **Nenhum cookie ou pixel de estatística, publicidade ou rastreamento de terceiros está ativo.**
- Não fazemos perfilamento comportamental para fins comerciais.

## 3. Como o aviso funciona
Os itens necessários não dependem de consentimento. As categorias **Estatísticas** e **Publicidade** existem apenas como opção de futura ativação: ficam **desligadas por padrão**, e qualquer uma só poderá ser ativada depois do seu consentimento. **Aceitar tudo**, **Rejeitar não essenciais** e **Personalizar** têm o mesmo destaque e o mesmo esforço. Você muda a escolha quando quiser em **Privacidade**.

## 4. Como controlar
Você pode apagar cookies e dados de armazenamento nas configurações do seu navegador. Bloquear os itens necessários impedirá o login.

## 5. Mudanças
Se passarmos a usar qualquer ferramenta adicional, atualizaremos esta Política e pediremos novo consentimento antes de ativá-la.
