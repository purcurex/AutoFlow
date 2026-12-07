<script setup lang="ts">
import { ref } from 'vue'
import brandWordmark from '@/assets/login/hyperzone-wordmark.png'
import { useRoute, useRouter } from 'vue-router'
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { useUserStore } from '@/stores'
import { BrandLogo, LanguageSwitch, ThemeToggle } from '@/components/ui'

const email = ref('')
const password = ref('')
const showPassword = ref(false)
const error = ref('')
const isLoading = ref(false)
const router = useRouter()
const route = useRoute()
const userStore = useUserStore()
const { t } = useI18n()

async function handleLogin() {
  if (!email.value || !password.value) {
    error.value = t('auth.loginRequired')
    return
  }
  isLoading.value = true
  error.value = ''
  try {
    await userStore.login(email.value, password.value)
    const target = route.query.redirect
    const redirect = typeof target === 'string' && target.startsWith('/') && !target.startsWith('//') && target !== '/' ? target : route.path.startsWith('/m/') ? '/m' : '/dashboard'
    await router.replace(redirect)
  } catch (err: unknown) {
    const failure = err as { statusCode?: number; message?: string } | null
    error.value = failure?.statusCode === 401
      ? t('auth.invalidCredentials')
      : failure?.message || t('auth.loginFailed')
  } finally {
    isLoading.value = false
  }
}
</script>

<template>
  <main class="login-page">
    <div class="login-frame">
      <header class="login-header">
        <BrandLogo />
        <div class="login-tools"><LanguageSwitch /><ThemeToggle /></div>
      </header>
      <div class="login-layout">
        <section class="login-brand" aria-labelledby="login-brand-title">
          <div class="login-brand-caption">
            <img class="login-brand-logo" :src="brandWordmark" alt="HyperZone" width="1450" height="328" />
            <h1 id="login-brand-title">{{ t('brand.tagline') }}</h1>
            <p class="login-intro">{{ t('auth.platformIntro') }}</p>
            <div class="login-capabilities">
              <div><strong>{{ t('auth.discover') }}</strong><span>{{ t('auth.discoverCaption') }}</span></div>
              <div><strong>{{ t('auth.qualify') }}</strong><span>{{ t('auth.qualifyCaption') }}</span></div>
              <div><strong>{{ t('auth.connect') }}</strong><span>{{ t('auth.connectCaption') }}</span></div>
            </div>
          </div>
        </section>
        <section class="login-panel" aria-labelledby="login-heading">
          <div class="login-form-wrap">
            <div class="login-form-accent" aria-hidden="true" />
            <p class="login-form-eyebrow">HYPERZONE</p>
            <h2 id="login-heading">{{ t('auth.signInTitle') }}</h2>
            <p class="login-hint">{{ t('auth.loginHint') }}</p>
        <form class="login-form space-y-5" @submit.prevent="handleLogin">
          <label class="block"><span class="field-label">{{ t('auth.email') }}</span><span class="relative block"><Mail class="pointer-events-none absolute left-3 top-4 h-4 w-4 text-slate-400" /><input v-model="email" type="email" class="input login-input pl-10" :placeholder="t('auth.emailPlaceholder')" autocomplete="email" required /></span></label>
          <div>
            <label for="login-password" class="field-label">{{ t('auth.password') }}</label>
            <div class="relative">
              <LockKeyhole class="pointer-events-none absolute left-3 top-4 h-4 w-4 text-slate-400" />
              <input id="login-password" v-model="password" :type="showPassword ? 'text' : 'password'" class="input login-input pl-10 pr-12" :placeholder="t('auth.passwordPlaceholder')" autocomplete="current-password" required />
              <button type="button" class="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-md text-slate-400 transition hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500 dark:hover:text-primary-400" :aria-label="t(showPassword ? 'auth.hidePassword' : 'auth.showPassword')" :title="t(showPassword ? 'auth.hidePassword' : 'auth.showPassword')" aria-controls="login-password" @click="showPassword = !showPassword">
                <EyeOff v-if="showPassword" class="h-4 w-4" aria-hidden="true" />
                <Eye v-else class="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
          <div v-if="error" role="alert" class="rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300">{{ error }}</div>
          <button type="submit" class="btn btn-primary login-submit w-full" :disabled="isLoading"><span>{{ isLoading ? t('auth.loggingIn') : t('auth.login') }}</span><ArrowRight v-if="!isLoading" class="h-4 w-4" /></button>
        </form>
        <p class="mt-7 text-center text-sm text-slate-500">{{ t('auth.noAccount') }} <RouterLink to="/register" class="font-semibold text-primary-600 hover:text-primary-700 dark:text-primary-400">{{ t('auth.registerNow') }}</RouterLink></p>

          </div>
          <p class="login-panel-footer">{{ t('brand.tagline') }}</p>
        </section>
      </div>
      <footer class="login-footer"><span>© 2026 HyperZone</span><span>{{ t('auth.audience') }}</span></footer>
    </div>
  </main>
</template>

<style scoped>
.login-page{min-height:100vh;min-height:100svh;display:flex;align-items:center;padding:36px 48px;background:radial-gradient(ellipse at 10% 0%,color-mix(in srgb,var(--color-primary) 7%,transparent),transparent 55%),var(--color-background);color:var(--color-text)}
.login-frame{width:100%;max-width:1520px;margin:auto}
.login-header{display:flex;justify-content:space-between;align-items:center;gap:20px;margin-bottom:30px}
.login-tools{display:flex;align-items:center;gap:8px}
.login-layout{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(380px,1fr);min-height:650px;overflow:hidden;border:1px solid var(--color-border);border-radius:20px;background:var(--color-surface);box-shadow:0 24px 80px -36px rgb(21 40 64 / .26)}
.login-brand{position:relative;isolation:isolate;min-width:0;display:flex;align-items:center;overflow:hidden;background:linear-gradient(135deg,#12a0d8 0%,#0782b8 48%,#066b9f 100%)}
.login-brand-logo{display:block;width:240px;max-width:100%;height:auto;margin-bottom:24px;filter:brightness(0) invert(1)}
.login-brand-caption{padding:48px;width:100%;color:#fff}
.login-brand h1{font-size:clamp(26px,2.2vw,36px);line-height:1.4;font-weight:650;letter-spacing:-.02em;max-width:580px}
.login-intro{max-width:490px;margin-top:16px;line-height:1.9;font-size:14px;color:#fff}
.login-capabilities{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;border-top:1px solid rgb(255 255 255 / .19);padding-top:25px;margin-top:32px}
.login-capabilities strong{display:block;font-size:13px;font-weight:600;margin-bottom:7px;color:#fff}
.login-capabilities span{display:block;font-size:11px;line-height:1.6;color:#fff}
.login-panel{position:relative;display:flex;align-items:center;justify-content:center;padding:64px 48px 80px;background:var(--color-surface)}
.login-form-wrap{width:100%;max-width:360px}
.login-form-accent{width:30px;height:4px;border-radius:3px;background:var(--color-primary);margin-bottom:25px}
.login-form-eyebrow{font-size:10px;letter-spacing:.18em;font-weight:700;color:var(--color-primary);margin-bottom:10px}
.login-panel h2{font-size:27px;line-height:1.45;font-weight:650;letter-spacing:.01em;color:var(--color-text)}
.login-hint{margin-top:10px;font-size:13px;line-height:1.8;color:var(--color-text-secondary)}
.login-form{margin-top:32px}
.login-input{height:46px;border-radius:8px;font-size:14px}
.login-input:focus-visible{outline:2px solid color-mix(in srgb,var(--color-primary) 55%,transparent);outline-offset:2px}
.login-submit{min-height:46px;border-radius:8px;font-size:14px;margin-top:25px;gap:12px;box-shadow:0 6px 16px -9px var(--color-primary)}
.login-panel-footer{position:absolute;bottom:28px;font-size:11px;letter-spacing:.07em;color:var(--color-text-secondary)}
.login-footer{display:flex;justify-content:space-between;gap:24px;margin-top:23px;font-size:11px;line-height:1.7;color:var(--color-text-secondary)}
:global(.dark) .login-layout{box-shadow:0 24px 80px -36px rgb(0 0 0 / .65)}
:global(.dark) .login-brand{background:linear-gradient(135deg,#087eaf 0%,#086b9a 48%,#07517b 100%)}
@media(min-width:1800px){.login-layout{min-height:740px}.login-brand-caption{padding:60px}.login-panel{padding-inline:70px}.login-form-wrap{max-width:380px}}
@media(max-width:1100px){.login-page{padding:28px}.login-layout{grid-template-columns:minmax(0,1fr) minmax(350px,1fr);min-height:600px}.login-brand-logo{width:210px}.login-brand-caption{padding:32px}.login-capabilities{gap:12px}.login-panel{padding-inline:32px}}
@media(max-width:800px){.login-page{padding:24px;align-items:center}.login-frame{max-width:480px}.login-header{margin-bottom:25px}.login-layout{display:block;min-height:0;border-radius:16px}.login-brand{display:none}.login-panel{padding:42px 32px 75px}.login-form-wrap{max-width:none}.login-footer{justify-content:center;text-align:center}.login-footer span:last-child{display:none}}
@media(max-width:400px){.login-page{padding:20px 16px}.login-panel{padding:32px 24px 65px}.login-header{gap:8px}.login-header :deep(.brand-mark){width:30px;height:30px}.login-header :deep(strong){font-size:14px}.login-header :deep(.text-\[11px\]){font-size:9px}}
@media(min-width:801px) and (max-height:760px){.login-page{padding-block:20px}.login-header{margin-bottom:18px}.login-layout{min-height:550px}.login-footer{margin-top:16px}.login-panel{padding-block:38px 64px}}
</style>
