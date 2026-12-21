import "./globals.css";
export const metadata = {
  title: "Rental Scout",
  description: "Private rental search workspace",
};
export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
