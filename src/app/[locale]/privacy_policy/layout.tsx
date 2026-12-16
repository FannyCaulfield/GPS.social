import { auth } from "@/app/auth"
import { redirect } from "next/navigation"
import { ZoneIntl } from "@/i18n/ZoneIntl"

export default async function PrivaryPolicyLayout({
  children,
}: {
  children: React.ReactNode
}) {

  return <ZoneIntl zone="privacy">{children}</ZoneIntl>
}
