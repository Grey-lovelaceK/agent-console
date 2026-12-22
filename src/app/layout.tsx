import type { Metadata } from "next";
import { Bricolage_Grotesque, Geist, Geist_Mono } from 'next/font/google'
import './globals.css'

const geistSans = Geist({ variable: '--font-geist-sans', subsets: ['latin'] })
const geistMono = Geist_Mono({ variable: '--font-geist-mono', subsets: ['latin'] })

/**
 * La misma voz de display que el portafolio y que el otro sistema.
 *
 * Bricolage Grotesque variable, con los ejes de ancho y optico abiertos. Que
 * los tres se lean como hechos por la misma mano es el punto, no una
 * coincidencia: el portafolio los muestra uno al lado del otro.
 */
const bricolage = Bricolage_Grotesque({
  variable: '--font-bricolage',
  subsets: ['latin'],
  axes: ['opsz', 'wdth'],
})

export const metadata: Metadata = {
  title: 'Agent Console — agentes con traza auditable y freno humano',
  description:
    'Panel para ejecutar agentes con herramientas: traza paso a paso, costo por token, evaluaciones y aprobación humana obligatoria para toda acción que cambia datos.',
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="es"
      className={`${geistSans.variable} ${geistMono.variable} ${bricolage.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-ink-950 font-sans text-cream-200">{children}</body>
    </html>
  );
}
