'use client';

import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { AnalyticsClient, reloadAnalyticsDocument } from './client';
import { resolveMeasurementId } from './config';
import { TODO_CREATED_EVENT } from './events';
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
  const [measurementId, setMeasurementId] = useState<string | null>(null);
  const [choice, setChoice] = useState<ConsentChoice | null>(null);
  const [open, setOpen] = useState(false);
  const clientRef = useRef<AnalyticsClient | null>(null);
  const [storageError, setStorageError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/analytics/config', { cache: 'no-store', signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        if (controller.signal.aborted) return;
        const resolved = resolveMeasurementId(payload?.measurementId);
        if (!resolved) return;
        const saved = storedConsent(consentKey(resolved));
        setMeasurementId(resolved);
        setChoice(saved);
        setOpen(saved === null);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!measurementId || choice !== 'granted') return;
    if (storedConsent(consentKey(measurementId)) !== 'granted') {
      if (clientRef.current?.withdraw()) reloadAnalyticsDocument();
      return;
    }
    clientRef.current ??= new AnalyticsClient(measurementId);
    clientRef.current.visit(pathname);
  }, [measurementId, choice, pathname]);

  useEffect(() => {
    if (!measurementId) return;
    const synchronize = () => {
      const saved = storedConsent(consentKey(measurementId));
      // Honor expired, unavailable or removed consent and changes from other tabs.
      if (saved !== 'granted' && choice === 'granted') {
        const reload = clientRef.current?.withdraw();
        setChoice(saved);
        if (saved === null) setOpen(true);
        if (reload) reloadAnalyticsDocument();
      } else if (saved !== choice && saved !== null) {
        setChoice(saved);
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === consentKey(measurementId) || event.key === null) {
        synchronize();
      }
    };
    const onTodoCreated = () => {
      if (choice === 'granted' && storedConsent(consentKey(measurementId)) === 'granted') {
        clientRef.current?.todoCreated();
      }
    };
    window.addEventListener(TODO_CREATED_EVENT, onTodoCreated);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', synchronize);
    const timer = window.setInterval(synchronize, 60_000);
    return () => {
      window.removeEventListener(TODO_CREATED_EVENT, onTodoCreated);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', synchronize);
      window.clearInterval(timer);
    };
  }, [measurementId, choice]);

  useEffect(
    () => () => {
      clientRef.current?.withdraw();
    },
    [],
  );

  const decide = (next: ConsentChoice) => {
    if (!measurementId) return;
    const persisted = persistConsent(consentKey(measurementId), next);
    const effective = persisted ? next : 'denied';
    const reload = effective === 'denied' && clientRef.current?.withdraw();
    setChoice(effective);
    setStorageError(!persisted);
    setOpen(!persisted);
    if (reload && persisted) reloadAnalyticsDocument();
  };

  if (!measurementId) return null;
  return (
    <>
      <Button size="small" onClick={() => setOpen(true)} sx={{ display: 'block', mx: 'auto' }}>
        Налаштування аналітики
      </Button>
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
            За вашою згодою Google Analytics може вимірювати відвідування сторінок та створення
            задач для покращення сайту. Рекламне відстеження вимкнено. Ви можете змінити вибір у
            налаштуваннях аналітики.
          </DialogContentText>
          {storageError && (
            <DialogContentText role="alert" color="error">
              Не вдалося зберегти вибір. Аналітика вимкнена.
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
