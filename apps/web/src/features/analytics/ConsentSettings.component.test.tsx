import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, afterEach, expect, test, vi } from 'vitest';

import { ConsentSettings } from './ConsentSettings';
import * as analyticsClient from './client';
import { recordTodoCreated } from './events';
import { consentKey, consentRecord } from './consent';

const route = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.path }));
const DUMMY_MEASUREMENT_ID = 'G-PFCDEMO01';
const demo = { measurementId: DUMMY_MEASUREMENT_ID };
const key = consentKey(DUMMY_MEASUREMENT_ID);
const testWindow = window as Window & { dataLayer?: ArrayLike<unknown>[]; gtag?: unknown };
const commands = () => (testWindow.dataLayer ?? []).map((item) => Array.from(item));
const pageViews = () => commands().filter((cmd) => cmd[0] === 'event' && cmd[1] === 'page_view');
const dialog = () => screen.getByRole('dialog', { name: 'Згода на аналітику' });
const choose = async (name: string) =>
  userEvent.click(within(dialog()).getByRole('button', { name }));
const configure = (config: unknown) =>
  vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify(config)));

beforeEach(() => {
  route.path = '/';
  localStorage.clear();
  delete testWindow.dataLayer;
  delete testWindow.gtag;
  vi.spyOn(analyticsClient, 'reloadAnalyticsDocument').mockImplementation(() => {});
  configure(demo);
});
afterEach(() => {
  localStorage.clear();
});

test('disabled or invalid configuration renders no settings or third-party tag', async () => {
  configure({ measurementId: 'invalid' });
  render(<ConsentSettings />);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('button', { name: 'Налаштування аналітики' })).not.toBeInTheDocument();
  expect(commands()).toHaveLength(0);
  expect(document.querySelector('script[src*="googletagmanager"]')).toBeNull();
});

test('opt in, deduplicate routes, send a fixed TODO event and withdraw (mocked network)', async () => {
  const view = render(<ConsentSettings />);
  await screen.findByRole('dialog');
  expect(commands()).toHaveLength(0);
  expect(document.cookie).not.toContain('pfc_analytics');
  recordTodoCreated();
  expect(commands()).toHaveLength(0);
  await choose('Дозволити аналітику');
  await waitFor(() => expect(pageViews()).toHaveLength(1));
  expect(commands()[0]).toEqual([
    'consent',
    'default',
    {
      analytics_storage: 'denied',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    },
  ]);
  expect(commands()[1]).toEqual([
    'consent',
    'update',
    {
      analytics_storage: 'granted',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    },
  ]);
  expect(pageViews()[0][2]).toEqual({
    page_title: 'Home',
    page_location: window.location.origin + '/',
    page_referrer: '',
  });
  expect(document.querySelector('script[src*="googletagmanager"]')?.getAttribute('src')).toContain(
    DUMMY_MEASUREMENT_ID,
  );
  recordTodoCreated();
  expect(commands().filter((cmd) => cmd[1] === 'todo_created')).toEqual([
    ['event', 'todo_created', {}],
  ]);
  view.rerender(<ConsentSettings />);
  expect(pageViews()).toHaveLength(1);
  route.path = '/demo/theme';
  view.rerender(<ConsentSettings />);
  await waitFor(() => expect(pageViews()).toHaveLength(2));
  route.path = '/private/secret';
  view.rerender(<ConsentSettings />);
  expect(pageViews()).toHaveLength(2);
  route.path = '/demo';
  view.rerender(<ConsentSettings />);
  await waitFor(() => expect(pageViews()).toHaveLength(3));
  expect(JSON.stringify(commands())).not.toContain('/private/secret');
  recordTodoCreated();
  expect(commands().filter((cmd) => cmd[1] === 'todo_created')).toHaveLength(1);
  await userEvent.click(await screen.findByRole('button', { name: 'Налаштування аналітики' }));
  await choose('Відхилити аналітику');
  expect(JSON.parse(localStorage.getItem(key)!).choice).toBe('denied');
  route.path = '/';
  view.rerender(<ConsentSettings />);
  expect(pageViews()).toHaveLength(3);
  recordTodoCreated();
  expect(commands().filter((cmd) => cmd[1] === 'todo_created')).toHaveLength(1);
  expect(analyticsClient.reloadAnalyticsDocument).toHaveBeenCalledTimes(1);
  expect(document.querySelector('script[src*="googletagmanager"]')).toBeNull();
  expect(document.cookie).not.toContain('pfc_analytics');
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('stored refusal remains refused after reload; invalid/expired choice prompts again', async () => {
  localStorage.setItem(key, JSON.stringify(consentRecord('denied', Date.now())));
  const view = render(<ConsentSettings />);
  await screen.findByRole('button', { name: 'Налаштування аналітики' });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(commands()).toHaveLength(0);
  view.unmount();
  localStorage.setItem(key, JSON.stringify(consentRecord('granted', 0)));
  render(<ConsentSettings />);
  await screen.findByRole('dialog');
  expect(commands()).toHaveLength(0);
});

test('stored grant restores a single initial pageview, and storage withdrawal stops further measurement', async () => {
  localStorage.setItem(key, JSON.stringify(consentRecord('granted', Date.now())));
  const view = render(<ConsentSettings />);
  await waitFor(() => expect(pageViews()).toHaveLength(1));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  localStorage.removeItem(key);
  window.dispatchEvent(new StorageEvent('storage', { key }));
  await screen.findByRole('dialog');
  route.path = '/demo';
  view.rerender(<ConsentSettings />);
  expect(pageViews()).toHaveLength(1);
});

test('a storage failure cannot enable analytics', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('Storage unavailable');
  });
  render(<ConsentSettings />);
  await screen.findByRole('dialog');
  await choose('Дозволити аналітику');
  expect(await screen.findByRole('alert')).toHaveTextContent('Аналітика вимкнена');
  expect(commands()).toHaveLength(0);
});

test('live tag insertion is gated by a positive grant (DOM-only, no network)', async () => {
  configure({ measurementId: 'G-SYNTHETIC123' });
  render(<ConsentSettings />);
  await screen.findByRole('dialog');
  expect(document.querySelector('script[src*="googletagmanager"]')).toBeNull();
  expect(commands()).toHaveLength(0);
  await choose('Дозволити аналітику');
  await waitFor(() =>
    expect(document.querySelector('script[src*="googletagmanager"]')).not.toBeNull(),
  );
  expect(commands()[0]?.slice(0, 2)).toEqual(['consent', 'default']);
  expect(commands()[1]?.slice(0, 2)).toEqual(['consent', 'update']);
  expect(pageViews()).toHaveLength(1);
});
