import { ProfilePage } from "./ProfilePage";

export default async function ProfileRoute({
  searchParams,
}: {
  searchParams: Promise<{ handle?: string; tab?: string }>;
}) {
  const params = await searchParams;
  return (
    <ProfilePage
      targetHandle={params.handle}
      initialTab={params.tab === "saved" ? "saved" : "board"}
    />
  );
}
