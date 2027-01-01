import en from '../../../../messages/molar/en.json';
import fa from '../../../../messages/molar/fa.json';
import { meta, type PageProps } from '../../../../site/i18n';
import { language } from '../../../../site/locale';
import { Explorer } from '../../../../site/molar/explorer';

export const generateMetadata = meta('/education', 'education');

export default async function Education({ params }: PageProps) {
  return <Explorer copy={language((await params).locale) === 'fa' ? fa : en} />;
}
