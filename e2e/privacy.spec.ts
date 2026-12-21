import { expect, test } from '@playwright/test'
import { login, watchErrors } from './helpers'

test.describe('privacidade e segurança (sem login)', () => {
  test('banner de cookies: aceitar, rejeitar e personalizar com o mesmo destaque; nada pré-marcado; escolha persiste', async ({ page }) => {
    const errs = watchErrors(page)
    await page.goto('/')
    const banner = page.getByRole('dialog', { name: 'Preferências de cookies' })
    await expect(banner).toBeVisible()
    const [a, r, c] = await Promise.all(['Aceitar todos', 'Rejeitar não essenciais', 'Personalizar'].map((n) => banner.getByRole('button', { name: n }).boundingBox()))
    expect(a && r && c).toBeTruthy()
    expect(Math.abs(a!.height - r!.height)).toBeLessThan(2); expect(Math.abs(a!.height - c!.height)).toBeLessThan(2) // mesmo peso visual
    await banner.getByRole('button', { name: 'Personalizar' }).click()
    await expect(banner.getByRole('checkbox', { name: /Estatísticas/ })).not.toBeChecked()
    await expect(banner.getByRole('checkbox', { name: /Publicidade/ })).not.toBeChecked()
    await banner.getByRole('button', { name: 'Rejeitar não essenciais' }).click()
    await expect(banner).toBeHidden()
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('nv_cookie_prefs')!))
    expect(prefs.analytics).toBe(false); expect(prefs.marketing).toBe(false)
    await page.reload(); await expect(banner).toBeHidden()
    expect(errs).toEqual([])
  })
  for (const [path, h] of [['/privacidade', /Política de Privacidade/], ['/termos', /Termos de Uso/], ['/cookies', /Política de Cookies/]] as const) {
    test(`página pública ${path} abre sem login e sinaliza minuta`, async ({ page }) => {
      const errs = watchErrors(page)
      await page.goto(path)
      await expect(page.locator('h1').first()).toHaveText(h)
      await expect(page.getByText('requer revisão jurídica').first()).toBeVisible()
      expect(errs).toEqual([])
    })
  }
  test('política de privacidade não inventa dados do controlador', async ({ page }) => {
    await page.goto('/privacidade')
    await expect(page.getByText('[a preencher]').first()).toBeVisible()
  })
  test('recuperação de senha: resposta genérica e cadastro exige aceite dos termos', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('link', { name: 'Esqueci minha senha' }).click()
    await page.locator('input[type=email]').fill('qualquer@exemplo.com')
    await page.getByRole('button', { name: 'Enviar link' }).click()
    await expect(page.getByText('Se o e-mail estiver cadastrado')).toBeVisible()
    await page.goto('/')
    await page.getByRole('button', { name: 'Criar conta' }).click()
    const terms = page.getByRole('checkbox', { name: /Li e aceito/ })
    await expect(terms).not.toBeChecked()
    await expect(page.getByRole('checkbox', { name: /novidades/ })).not.toBeChecked()
  })
})

test.describe('privacidade e segurança (logado)', () => {
  test('segurança da conta lista a sessão atual e privacidade registra solicitação com protocolo', async ({ page }) => {
    const errs = watchErrors(page)
    await login(page)
    await page.goto('/security')
    await expect(page.getByRole('heading', { name: 'Sessões ativas' })).toBeVisible()
    await expect(page.getByText('esta sessão').first()).toBeVisible()
    await page.goto('/privacy')
    await page.getByRole('button', { name: 'Enviar solicitação' }).click()
    await expect(page.locator('code', { hasText: /^PRV-\d{4}-/ }).first()).toBeVisible()
    expect(errs).toEqual([])
  })
})
