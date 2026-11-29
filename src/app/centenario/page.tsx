import { CampaignExperience } from '../campaign-experience';

export const metadata = { title: 'Toque Navideño · Centenario Shopping', description: 'Descubrí la campaña navideña de Centenario Shopping en Corrientes.', manifest: '/manifest-centenario.webmanifest' };

export default function CentenarioPage() {
  return <CampaignExperience initialShopping="centenario" />;
}
