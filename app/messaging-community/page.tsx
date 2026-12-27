import { MessagingClient } from "./MessagingClient";

export default async function MessagingCommunityPage({
  searchParams,
}: {
  searchParams: Promise<{ channel?: string }>;
}) {
  const params = await searchParams;
  return <MessagingClient initialChannelId={params.channel} />;
}
