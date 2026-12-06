import type { AnalyticsConfig } from './config';
import { consentSignals } from './consent';

const COOKIE_PREFIX = 'pfc_analytics';
const pageNames = new Map([
  ['/', 'Home'],
  ['/demo', 'Demo catalog'],
  ['/demo/theme', 'Theme demo'],
  ['/demo/layout', 'Layout demo'],
  ['/demo/notifications', 'Notification demo'],
]);

export function analyticsPage(path: string, origin: string) {
  const title = pageNames.get(path);
  return title ? { page_title: title, page_location: origin + path } : null;
}

type GoogleWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
};

// This client is created per browser document, after opt-in. It never queues pre-consent events.
export class AnalyticsClient {
  private currentPath: string | null = null;
  private previousLocation = '';
  private initialized = false;
  private enabled = false;
  private script: HTMLScriptElement | null = null;

  constructor(private readonly config: Exclude<AnalyticsConfig, { mode: 'disabled' }>) {}

  private get browser() {
    return window as GoogleWindow;
  }

  private send(...args: unknown[]) {
    this.browser.gtag?.(...args);
  }

  private disable(disabled: boolean) {
    Reflect.set(this.browser, `ga-disable-${this.config.measurementId}`, disabled);
  }

  visit(path: string) {
    const page = analyticsPage(path, window.location.origin);
    if (!page) {
      this.disable(true);
      this.currentPath = null;
      this.previousLocation = '';
      this.enabled = false;
      return;
    }
    if (this.enabled && this.currentPath === path) return;
    this.disable(false);
    if (!this.initialized) {
      const browser = this.browser;
      const dataLayer = (browser.dataLayer ??= []);
      browser.gtag = function () {
        // Google expects the original Arguments object on its data layer.
        // eslint-disable-next-line prefer-rest-params -- Google tag protocol uses an Arguments object.
        dataLayer.push(arguments);
      };
      this.send('consent', 'default', consentSignals('denied'));
      this.send('consent', 'update', consentSignals('granted'));
      this.send('js', new Date());
      this.send('set', { ...page, page_referrer: '' });
      this.send('config', this.config.measurementId, {
        send_page_view: false,
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
        cookie_prefix: COOKIE_PREFIX,
        cookie_domain: 'none',
        cookie_path: '/',
      });
      if (this.config.mode === 'live') {
        const script = document.createElement('script');
        script.async = true;
        script.src = 'https://www.googletagmanager.com/gtag/js?id=' + this.config.measurementId;
        document.head.append(script);
        this.script = script;
      }
      this.initialized = true;
    }
    this.send('set', { ...page, page_referrer: this.previousLocation });
    this.send('event', 'page_view', { ...page, page_referrer: this.previousLocation });
    this.previousLocation = page.page_location;
    this.currentPath = path;
    this.enabled = true;
  }

  demoInteraction() {
    if (this.enabled && this.config.mode === 'demo') {
      this.send('event', 'pfc_demo_interaction', { demo_action: 'button_click' });
    }
  }

  // The disable switch is set before the denied update. A live document must be
  // reloaded to discard the third-party runtime after withdrawal.
  withdraw(): boolean {
    if (!this.initialized) return false;
    this.disable(true);
    this.send('consent', 'update', consentSignals('denied'));
    this.script?.remove();
    this.script = null;
    const names = [
      COOKIE_PREFIX + '_ga',
      COOKIE_PREFIX + '_ga_' + this.config.measurementId.slice(2),
    ];
    for (const name of names) {
      document.cookie = name + '=; Max-Age=0; Path=/; SameSite=Lax';
    }
    this.enabled = false;
    this.currentPath = null;
    this.previousLocation = '';
    this.initialized = false;
    return this.config.mode === 'live';
  }
}
