import { CampaignExperience } from '../campaign-experience';

export const metadata = { title: 'Toque Navideño · Sarmiento Shopping', description: 'Encontrá las esferas con deseos en Sarmiento Shopping, hacé tu toque y llevate un premio.' };

export default function SarmientoPage() {
  return <CampaignExperience initialShopping="sarmiento" />;
}
