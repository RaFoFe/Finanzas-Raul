# Finanzas de Raúl (PWA offline-first)

App PWA offline-first (vanilla HTML/CSS/JS). Datos en IndexedDB (fallback a localStorage). Se instala en móvil y funciona sin conexión.

## Abrir en local
El service worker NO funciona en file://, así que abre con servidor:

```bash
python -m http.server 8080
```

Luego entra en:
- http://localhost:8080

## Subir a GitHub Pages (gratis)
1. Crea repo y sube estos archivos a la raíz.
2. En GitHub: Settings -> Pages -> "Deploy from a branch"
3. Branch: main, folder: / (root)
4. Abre la URL que te da GitHub Pages.
5. En móvil: "Añadir a pantalla de inicio".

## Backup
- Botón "Exportar" arriba.
- Importar y reset total están en "Ajustes y Consejos".
