import { expect, test } from '@playwright/test';
import { signInNewDentist } from './sign-in';

/**
 * An X-ray becomes the patient's 3D model by the dentist's hand alone, so the test needs no AI:
 * upload, add a finding and a position, submit, and find both in the record.
 */

test('a dentist builds the 3D model of an X-ray and it enters the record', async ({ page }) => {
  await signInNewDentist(page, 'XRAY');
  await page.goto('/patients/new');
  await page.getByLabel('Given name').fill('Mira');
  await page.getByLabel('Family name').fill(`Panorama ${Date.now().toString(36)}`);
  await page.getByLabel('Date of birth').fill('1971-11-02');
  await page.getByLabel('Sex').selectOption('female');
  await page.getByRole('button', { name: 'Register patient' }).click();
  await page.getByRole('link', { name: 'X-rays & 3D' }).click();

  const drawn = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 600;
    canvas.getContext('2d')!.fillRect(0, 0, 1200, 600);
    return canvas.toDataURL('image/jpeg').split(',')[1]!;
  });
  await page.getByLabel('OPG image').setInputFiles({
    name: 'opg.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(drawn, 'base64'),
  });
  await page.getByRole('button', { name: 'Upload OPG' }).click();
  await page.getByRole('link', { name: 'Open 3D review' }).click();

  const model = page.getByTestId('teeth-3d');
  await expect(model).toHaveAttribute('data-ready', 'true');
  const area = (await model.boundingBox())!;
  await page.mouse.click(area.x + area.width / 2 - 15, area.y + area.height * 0.42);
  await page.getByRole('button', { name: 'Add finding' }).click();
  await page.getByRole('combobox', { name: /^Finding/ }).selectOption('missing');
  const finding = page.getByRole('listitem', { name: /: Missing$/ });
  await finding.getByLabel(/^Tooth/).selectOption('16');
  await page.getByRole('button', { name: 'Add position' }).click();
  // A missing tooth cannot stand anywhere, so the position has to go to another tooth.
  const position = page.getByRole('listitem', { name: /: Position$/ });
  await expect(position).toContainText('A missing tooth cannot have');
  const submit = page.getByRole('button', { name: 'Save 3D model to the record' });
  await page.getByLabel(/looked at every tooth/).check();
  await expect(submit).toBeDisabled();
  await position.getByLabel(/^Tooth/).selectOption('17');
  await position.getByLabel('Lean').fill('30');
  // Tooth 17 is selected now. It can have several findings, and one that the list does not name.
  await page.getByRole('button', { name: 'Add finding' }).click();
  await page.getByRole('combobox', { name: /^Finding/ }).selectOption('periapical_lesion');
  await page.getByRole('button', { name: 'Add finding' }).click();
  await page.getByRole('combobox', { name: /^Finding/ }).selectOption('other');
  await page.getByLabel(/looked at every tooth/).check();
  await expect(submit).toBeDisabled();
  await page.getByLabel('Note for the record').fill('Tooth jewel');
  // Every edit asks for a new look.
  await expect(page.getByLabel(/looked at every tooth/)).not.toBeChecked();
  await page.getByLabel(/looked at every tooth/).check();
  await submit.click();

  await expect(page.getByRole('heading', { name: 'What the dentist changed' })).toBeVisible();
  await expect(page.getByText('0 approved, 0 corrected, 0 rejected, 4 added')).toBeVisible();
  await expect(submit).toHaveCount(0);

  await page.getByRole('link', { name: /X-rays of this patient/ }).click();
  await expect(page.getByText('Reviewed', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Overview' }).click();
  await page.getByRole('button', { name: 'Diagram' }).click();
  await expect(page.getByLabel(/^Tooth 16, Missing/)).toBeVisible();
  await expect(page.getByLabel(/^Tooth 17, Root tip infection.*Tooth jewel/)).toBeVisible();
});
