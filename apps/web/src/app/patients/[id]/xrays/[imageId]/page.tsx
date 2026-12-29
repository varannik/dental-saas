'use client';

import type { PatientChart, PatientImages } from '@dental/contracts';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { AppFrame } from '../../../../../components/app-frame';
import { ModelStudio } from '../../../../../components/model-studio';
import { PatientBanner, usePatientHeader } from '../../../../../components/patient-banner';
import { RequireSession } from '../../../../../components/require-session';
import { api } from '../../../../../lib/api';
import { useSession } from '../../../../../lib/session';
import { isWaiting, READING_POLL_MS } from '../../../../../lib/xrays';
import messages from '../../../../../messages/en.json';

const t = messages.studio;

export default function StudioPage() {
  return (
    <RequireSession>
      <Studio />
    </RequireSession>
  );
}

function Studio() {
  const { id, imageId } = useParams<{ id: string; imageId: string }>();
  const { authed } = useSession();
  const { patient, allergies } = usePatientHeader(id);
  const [data, setData] = useState<{ images: PatientImages; chart: PatientChart } | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const [images, chart] = await Promise.all([
        authed((token) => api.listImages(token, id)),
        authed((token) => api.getChart(token, id)),
      ]);
      setData({ images, chart });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [authed, id]);
  useEffect(() => {
    void load();
  }, [load]);

  const image = data?.images.images.find((each) => each.id === imageId);
  const waiting = image ? isWaiting(image) : false;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void load(), READING_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, load]);

  return (
    <AppFrame
      focus={{ patientId: id }}
      activity={false}
      patientBanner={patient && <PatientBanner patient={patient} allergies={allergies} />}
    >
      <Link
        href={`/patients/${id}?tab=xrays`}
        className="mb-4 inline-block text-neutral-600 hover:text-neutral-900"
      >
        ← {t.back}
      </Link>
      {data && image ? (
        <ModelStudio image={image} data={data.images} chart={data.chart} onChanged={load} />
      ) : (
        <p className="text-neutral-600">
          {data ? t.notFound : failed ? messages.xrays.loadFailed : messages.shell.loading}
        </p>
      )}
    </AppFrame>
  );
}
