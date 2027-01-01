import { getTranslations, meta, type PageProps } from '../../../../site/i18n';
import { Intake } from '../../../../site/intake';
import { language } from '../../../../site/locale';
import { Page } from '../../../../site/page';

export const generateMetadata = meta('/consultation', 'digital', { hidden: true });

export default async function Consultation({ params }: PageProps) {
  const t = getTranslations(language((await params).locale));
  return (
    <Page title={t('digital')}>
      <Intake />
    </Page>
  );
}
