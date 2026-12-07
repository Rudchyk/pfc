import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { LoadingProvider, useGlobalLoading } from './LoadingProvider';
import { NotificationProvider, useNotifier } from './NotificationProvider';

function LoadingConsumer({ onStart }: { onStart: (release: () => void) => void }) {
  const begin = useGlobalLoading();
  return <button onClick={() => onStart(begin())}>Start</button>;
}

function NotificationConsumer() {
  const notify = useNotifier();
  return (
    <button
      onClick={() => {
        notify('First', 'success');
        notify('Second', 'info');
        notify('Third', 'warning');
        notify('Fourth', 'error');
      }}
    >
      Enqueue
    </button>
  );
}

afterEach(() => vi.useRealTimers());

test('overlapping loading tokens release independently, including repeated cleanup', () => {
  const releases: (() => void)[] = [];
  render(
    <LoadingProvider>
      <LoadingConsumer onStart={(release) => releases.push(release)} />
    </LoadingProvider>,
  );
  const start = screen.getByRole('button', { name: 'Start' });
  const progress = () => screen.queryByRole('progressbar', { name: 'Завантаження' });
  expect(progress()).not.toBeInTheDocument();
  fireEvent.click(start);
  fireEvent.click(start);
  expect(progress()).toBeInTheDocument();
  act(() => releases[0]());
  act(() => releases[0]());
  expect(progress()).toBeInTheDocument();
  act(() => releases[1]());
  expect(progress()).not.toBeInTheDocument();
  fireEvent.click(start);
  expect(progress()).toBeInTheDocument();
  act(() => releases[2]());
  expect(progress()).not.toBeInTheDocument();
});

test('notifications maintain FIFO order and manual and automatic dismissal', () => {
  vi.useFakeTimers();
  render(
    <NotificationProvider>
      <NotificationConsumer />
    </NotificationProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Enqueue' }));
  const alert = () => screen.getByRole('alert');
  expect(alert()).toHaveTextContent('First');
  expect(screen.queryByText('Second')).not.toBeInTheDocument();
  fireEvent.click(within(alert()).getByRole('button', { name: /close/i }));
  expect(alert()).toHaveTextContent('Second');
  act(() => vi.advanceTimersByTime(6000));
  expect(alert()).toHaveTextContent('Third');
  fireEvent.click(within(alert()).getByRole('button', { name: /close/i }));
  expect(alert()).toHaveTextContent('Fourth');
  act(() => vi.advanceTimersByTime(6000));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
