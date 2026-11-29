import { BasesPage } from '../../bases-page';

export const revalidate = 300;
export const metadata = { title: 'Bases y condiciones · Toque Navideño · Centenario Shopping' };

export default function Page() {
  return <BasesPage shopping="centenario" />;
}
