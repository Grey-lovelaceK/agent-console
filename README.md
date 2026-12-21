# Agent Console

Panel para ejecutar agentes de IA con herramientas, de modo que después se pueda
responder la única pregunta que importa en producción: **¿por qué hizo eso, y
quién lo autorizó?**

**Demo:** https://agent-console-rouge.vercel.app

---

## El problema

Un agente con acceso a herramientas que escriben es un proceso automatizado con
permisos de escritura y sin registro. Cuando algo sale mal —un pedido duplicado,
un stock ajustado de más— no hay forma de reconstruir qué pasó: solo queda la
respuesta final en lenguaje natural, que es exactamente la parte menos confiable.

Y la salvaguarda habitual es poner en el prompt "pide confirmación antes de
hacer cambios". Eso no es un control: es una sugerencia. Lo medí en este mismo
proyecto —está documentado más abajo— y el modelo la cumplió de la peor forma
posible.

## Las decisiones

**1. Una ejecución es una secuencia de pasos, no una respuesta.**
Cada llamada al modelo y cada llamada a herramienta se guarda en `steps` con sus
argumentos, su resultado, sus tokens y su duración. La respuesta final es el
último paso, no el único dato.

**2. Lo que cambia datos se detiene y espera a una persona.**
Cada herramienta declara `mutates`. Si es `true`, el runner **no la ejecuta**:
crea una aprobación pendiente, deja la ejecución en `awaiting_approval` y
retorna. Es una rama del código, no una línea del prompt.

**3. El estado vive entero en la base.**
`runs.messages` guarda la conversación completa en formato de la API. Reanudar
tras una aprobación es el mismo camino que arrancar: nada quedó vivo en memoria,
así que la decisión puede llegar media hora después y desde otra invocación.

**4. Un agente solo ve las herramientas que tiene concedidas.**
Si pide otra, no se ejecuta y se le devuelve el error *como resultado de la
herramienta*, para que pueda corregirse en el paso siguiente en vez de romper
la ejecución.

**5. El tope de pasos es un final legítimo, no un error.**
`max_steps` evita que un agente gire indefinidamente gastando tokens.

**6. Los reintentos usan el número que da el proveedor.**
Ante un 429, se lee `retry-after` o se extrae el "try again in 6s" del propio
mensaje de error, en vez de adivinar con un backoff ciego. El exponencial queda
solo de respaldo.

**7. Las evaluaciones afirman cosas verificables a máquina.**
Texto presente, herramienta llamada, tope de pasos, estado final. Nada de "la
respuesta es buena": eso es una opinión y no se puede correr en cada cambio.
La aserción más útil es `tool_not_called`, que detecta cuándo un cambio de
prompt convirtió un agente de consulta en uno que toca datos.

**8. Se habla HTTP directo contra la API del modelo, sin SDK.**
Son 40 líneas, deja ver el contrato real de tool-use —que es justo lo que este
proyecto explica— y evita una dependencia más que versionar.

---

## Tres cosas que el proyecto midió

**Pedir confirmación en el prompt no es un control.**
El primer prompt del operador decía que las acciones que cambian datos requieren
aprobación. El modelo respondió: *"¿Confirmas crear el pedido de 2 unidades del
SKU GRW-LED-240 para el cliente Soto?"* — y terminó la ejecución. Nunca llamó a
la herramienta, así que el sistema nunca pudo interceptar nada. La "aprobación"
era texto generado, indistinguible de una respuesta cualquiera y sin registro.
El prompt ahora prohíbe ese atajo explícitamente, pero el control real es el
código: con el prompt viejo, el peor caso era un agente que *dice* que pide
permiso sin que nadie lo dé.

**Una búsqueda con un solo `LIKE` devuelve vacío y el agente queda mudo.**
A "sustrato all mix 20 litros" el catálogo responde "Sustrato all mix 20 L". La
frase completa no coincide y la herramienta devolvía cero resultados. El agente
se comportó bien —dijo que no lo encontró en vez de inventar un SKU—, pero la
respuesta era falsa. Se corrigió buscando por palabra y ordenando por cuántas
coinciden.

**Una suite de evaluación puede fallar por estar mal escrita.**
Dos casos exigían `consultar_stock` y fallaban contra un agente que estaba bien:
`buscar_producto` ya devolvía el stock y resolvía la pregunta en una llamada en
vez de dos. La aserción medía el camino, no el resultado, y convertía la suite
en un test de implementación que cualquier mejora rompe. De ahí salió el tipo
`tool_called_any`. Resultado actual: **6/6**.

---

## Cómo correrlo

```bash
npm install
cp .env.example .env.local   # DATABASE_URL (Postgres) y GROQ_API_KEY
psql "$DATABASE_URL" -f db/schema.sql
npm run dev
```

Luego, en el panel, el botón **Sembrar datos de demostración** carga el catálogo,
los dos agentes y los seis casos de evaluación.

## Rutas

| Ruta | Qué hace |
|---|---|
| `POST /api/runs` | Lanza una ejecución (`{agent, input}`) |
| `GET /api/runs` | Últimas 25 ejecuciones |
| `GET /api/runs/:id` | Traza completa: pasos, aprobaciones y totales |
| `POST /api/approvals/:id` | Aprueba o rechaza y continúa (`{decision}`) |
| `POST /api/evals?agent=slug` | Corre la suite de ese agente |
| `GET /api/evals` | Último resultado de cada caso |
| `POST /api/admin/seed` | Siembra catálogo, agentes y casos |

## Los dos agentes

**Consultor de catálogo** — solo lee. Ninguna de sus herramientas cambia datos,
así que no puede detenerse a pedir permiso: no tiene nada que pedir.

**Operador de pedidos** — puede crear pedidos y ajustar stock. Cada una de esas
dos acciones detiene la ejecución.

## Lo que falta

- **Autenticación.** La demo es abierta a propósito; el modelo de permisos está
  en los agentes, no en los usuarios. Un uso real necesita saber *quién* aprobó.
- **Streaming.** La traza se carga al terminar el paso, no token a token.
- **Costo real.** La tabla de precios está escrita a mano; el proveedor no
  devuelve el cobro en la respuesta.
- **Ejecuciones largas.** Hay un tope de 60 s por invocación; una cadena de
  muchos pasos necesitaría el mismo patrón de cola que usa
  [relay](https://github.com/Grey-lovelaceK/relay).

---

Construido por [Cristian Florez](https://github.com/Grey-lovelaceK) · Next.js,
TypeScript, Postgres (Neon), Vercel.
