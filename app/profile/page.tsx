import { ProfilePage } from "./ProfilePage";

export default async function ProfileRoute({
  searchParams,
}: {
  searchParams: Promise<{ handle?: string }>;
}) {
  const params = await searchParams;
  return <ProfilePage targetHandle={params.handle} />;
}
