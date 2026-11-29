# Rackitect

**A visual rack planner for home labs, network closets, and small infrastructure setups.**

Rackitect helps you sketch, organize, and document rack layouts directly in the browser. Drag devices into a rack, adjust rack size, track ports and power, and export your layout when you want to keep a copy or move it somewhere else.

## Live Demo

[Open Rackitect](https://lucacri.github.io/Rackitect/)

## Features

- **Visual rack layout** — drag devices into rack units and rearrange them quickly.
- **Flexible rack sizes** — switch between common rack heights from compact home-lab racks to full cabinets.
- **Built-in device library** — includes common networking, compute, storage, power, KVM, UniFi, and shelf items.
- **Custom devices** — create or edit device templates with size, category, ports, and power details.
- **Shelf support** — place smaller devices like mini PCs, Raspberry Pis, ONTs, and bridges on rack shelves.
- **Power overview** — track rack power capacity and estimated device draw.
- **Port metadata** — document RJ45, SFP, USB, HDMI, serial, IPMI, and other connections.
- **Port map and cabling** — a faceplate view per device colored by speed with PoE marks; label what is plugged into each port and link ports to each other (patch panel to switch, switch to switch). Links travel in share links.
- **Cabling view** — every networked device's faceplate in rack order, across all racks. Tag ports or a range with colored groups (Cameras, APs, Servers, Uplinks…), see the far end of a link on hover, drag a cable to another port (or "Move to…") to move or swap it while the far end stays linked, and line a patch panel's jack N up with switch port N in one click.
- **Print sheet** — one page per rack with the drawing, power and install checklist, plus a cabling page with each device's faceplate and a cable list (from → to, group) for labeling cables.
- **Local persistence** — layouts are saved in your browser automatically.
- **Import/export** — save layouts as JSON and load them again later.

## Screenshots

_Screenshot coming soon._

## Tech Stack

- [React](https://react.dev/)
- [Vite](https://vitejs.dev/)
- Plain CSS
- Browser localStorage for persistence

## Run It Locally

See [DEVELOPMENT.md](DEVELOPMENT.md) for the quick local setup commands.

## Project Status

Rackitect is a personal project and is actively evolving. It is built for practical home-lab planning rather than formal data-center design.

## License

No license has been published yet.
