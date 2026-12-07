import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';

import { InstallApp } from './InstallApp';

const installButton = () => screen.getByRole('button', { name: 'Встановити застосунок' });
const match = vi.fn();
beforeEach(() => {
  match.mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal('matchMedia', match);
});

test('offers manual installation with iOS and Android guidance when no native prompt exists', async () => {
  render(<InstallApp />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await userEvent.click(installButton());
  const dialog = screen.getByRole('dialog', { name: 'Встановлення PFC' });
  expect(within(dialog).getByText(/Safari/)).toBeVisible();
  expect(within(dialog).getByText(/Android/)).toBeVisible();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Закрити' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});

test('invokes the native prompt once from a user click and hides the action after acceptance', async () => {
  render(<InstallApp />);
  const nativePrompt = vi.fn().mockResolvedValue(undefined);
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: nativePrompt,
    userChoice: Promise.resolve({ outcome: 'accepted' }),
  });
  act(() => {
    window.dispatchEvent(event);
  });
  expect(event.defaultPrevented).toBe(true);
  expect(nativePrompt).not.toHaveBeenCalled();
  await userEvent.click(installButton());
  expect(nativePrompt).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Встановити застосунок' })).not.toBeInTheDocument();
});

test('dismissed prompt leaves a manual way to install without reusing the event', async () => {
  render(<InstallApp />);
  const nativePrompt = vi.fn().mockResolvedValue(undefined);
  act(() => {
    window.dispatchEvent(
      Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt: nativePrompt,
        userChoice: Promise.resolve({ outcome: 'dismissed' }),
      }),
    );
  });
  await userEvent.click(installButton());
  await userEvent.click(installButton());
  expect(nativePrompt).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('dialog')).toBeVisible();
});

test('does not offer installation in standalone display mode', () => {
  match.mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  render(<InstallApp />);
  expect(screen.queryByRole('button', { name: 'Встановити застосунок' })).not.toBeInTheDocument();
});
