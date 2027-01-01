import type { Locale } from './locale';
export type Profile = {
  name: string;
  biography?: string;
  qualifications?: string;
  education?: string;
  specialties?: string;
  experience?: string;
  services?: string;
  address: string;
  hours?: string;
};
export const profiles: Record<Locale, Profile> = {
  fa: {
    name: 'دکتر مریم دامغانی',
    address: 'تهران، خیابان حافظ، نرسیده به پل کالج، پلاک ۳۳۸، طبقهٔ همکف، واحد ۱',
  },
  en: {
    name: 'Dr. Maryam Damghani',
    address:
      'Unit 1, Ground Floor, No. 338, Hafez Street, just before College Bridge, Tehran, Iran',
  },
};
export const contact: {
  appointments: string;
  landlines: string[];
  email?: string;
  portrait?: string;
  booking?: string;
} = {
  appointments: '+98 937 644 1842',
  landlines: ['+98 21 6648 8698', '+98 21 6648 8697'],
};
// Pin from !3d / !4d in the supplied Google Maps redirect, not the viewport centre.
const pin = '35.701883,51.4126287';
export const location = {
  url: 'https://maps.app.goo.gl/88hkGXbkzJSgaF7L9',
  directions: 'https://www.google.com/maps/dir/?api=1&destination=' + pin,
  embed: (locale: string) => `https://www.google.com/maps?q=${pin}&hl=${locale}&z=16&output=embed`,
};
