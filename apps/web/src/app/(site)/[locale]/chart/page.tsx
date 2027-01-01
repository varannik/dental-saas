import { ConsultationLink, Page } from '../../../../site/page';
import { Chart } from '../../../../site/chart';
import { language } from '../../../../site/locale';
import { getTranslations, meta, type PageProps } from '../../../../site/i18n';
export const generateMetadata = meta('/chart', 'chart');
export default async function ChartPage({ params }: PageProps) {
  const l = language((await params).locale);
  const t = getTranslations(l);
  return (
    <Page title={t('chart')}>
      <div className="stack">
        <Chart />
        <div className="row">
          <ConsultationLink />
        </div>
      </div>
    </Page>
  );
}
