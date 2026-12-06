'use client';

import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { AnalyticsClient } from './client';
import { resolveAnalyticsConfig, type AnalyticsConfig } from './config';
import { consentKey, consentRecord, parseConsent, type ConsentChoice } from './consent';

function storedConsent(key: string) {
  try {
    const raw = localStorage.getItem(key);
    const choice = parseConsent(raw, Date.now());
    // Never restore a grant from storage that cannot be updated or withdrawn.
    if (choice === 'granted' && raw !== null) localStorage.setItem(key, raw);
    return choice;
  } catch {
    return null;
  }
}

function persistConsent(key: string, choice: ConsentChoice) {
  try {
    localStorage.setItem(key, JSON.stringify(consentRecord(choice, Date.now())));
    return true;
  } catch {
    if (choice === 'denied') {
      try {
        localStorage.removeItem(key);
      } catch {
        // Tracking remains disabled in this document even when storage fails.
      }
    }
    return false;
  }
}

export function ConsentSettings() {
  const pathname = usePathname();
  const [config, setConfig] = useState<AnalyticsConfig>({ mode: 'disabled' });
  const [choice, setChoice] = useState<ConsentChoice | null>(null);
  const [open, setOpen] = useState(false);
  const client = useRef<AnalyticsClient | null>(null);
  const [storageError, setStorageError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/analytics/config', { cache: 'no-store', signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        if (controller.signal.aborted) return;
        const resolved = resolveAnalyticsConfig(payload?.mode, payload?.measurementId);
        if (resolved.mode === 'disabled') return;
        const saved = storedConsent(consentKey(resolved));
        setConfig(resolved);
        setChoice(saved);
        setOpen(saved === null);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (config.mode === 'disabled' || choice !== 'granted') return;
    if (storedConsent(consentKey(config)) !== 'granted') {
      if (client.current?.withdraw()) window.location.reload();
      return;
    }
    client.current ??= new AnalyticsClient(config);
    client.current.visit(pathname);
  }, [config, choice, pathname]);

  useEffect(() => {
    if (config.mode === 'disabled') return;
    const synchronize = () => {
      const saved = storedConsent(consentKey(config));
      // Honor expired, unavailable or removed consent and changes from other tabs.
      if (saved !== 'granted' && choice === 'granted') {
        const reload = client.current?.withdraw();
        setChoice(saved);
        if (saved === null) setOpen(true);
        if (reload) window.location.reload();
      } else if (saved !== choice && saved !== null) {
        setChoice(saved);
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === consentKey(config) || event.key === null) {
        synchronize();
      }
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', synchronize);
    const timer = window.setInterval(synchronize, 60_000);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', synchronize);
      window.clearInterval(timer);
    };
  }, [config, choice]);

  useEffect(
    () => () => {
      client.current?.withdraw();
    },
    [],
  );

  const decide = (next: ConsentChoice) => {
    if (config.mode === 'disabled') return;
    const persisted = persistConsent(consentKey(config), next);
    const effective = persisted ? next : 'denied';
    const reload = effective === 'denied' && client.current?.withdraw();
    setChoice(effective);
    setStorageError(!persisted);
    setOpen(!persisted);
    if (reload && persisted) window.location.reload();
  };

  if (config.mode === 'disabled') return null;
  return (
    <>
      <Stack direction="row" spacing={1} sx={{ justifyContent: 'center', flexWrap: 'wrap' }}>
        <Button size="small" onClick={() => setOpen(true)}>
          Налаштування аналітики
        </Button>
        {config.mode === 'demo' && choice === 'granted' && (
          <Button
            size="small"
            onClick={() => {
              if (storedConsent(consentKey(config)) === 'granted')
                client.current?.demoInteraction();
            }}
          >
            Тестова подія аналітики
          </Button>
        )}
      </Stack>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        aria-labelledby="analytics-consent-title"
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle id="analytics-consent-title">Згода на аналітику</DialogTitle>
        <DialogContent>
          <DialogContentText>
            За вашою згодою ми можемо вимірювати відвідування сторінок для покращення сайту.
            Рекламне відстеження вимкнено. Ви можете змінити вибір у налаштуваннях аналітики.
          </DialogContentText>
          {storageError && (
            <DialogContentText role="alert" color="error">
              Не вдалося зберегти вибір. Аналітика вимкнена.
            </DialogContentText>
          )}
          {config.mode === 'demo' && (
            <DialogContentText sx={{ mt: 1 }}>
              Демонстраційний режим: дані не надсилаються до Google.
            </DialogContentText>
          )}
          <DialogContentText sx={{ mt: 1 }}>
            Поточний вибір:{' '}
            {choice === 'granted'
              ? 'дозволено'
              : choice === 'denied'
                ? 'відхилено'
                : 'не визначено'}
            .
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ flexWrap: 'wrap' }}>
          <Button variant="outlined" onClick={() => decide('denied')}>
            Відхилити аналітику
          </Button>
          <Button variant="outlined" onClick={() => decide('granted')}>
            Дозволити аналітику
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
