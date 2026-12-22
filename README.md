# Welcome to your Lovable project

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Open your project in the [Lovable editor](https://lovable.dev) and keep building.

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: connect the project to GitHub and every change made in Lovable is committed straight to your repository.
- **Full ownership**: this code is yours. Push to your repository and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## Built with

- TanStack Start
- TypeScript
- React
- Tailwind CSS

## Optional Flask API

The browser prototype runs without a backend. For integrations or API-based workflows, the optional [Flask API](backend/README.md) exposes CSV validation, anomaly analysis, forecasting, bill and carbon planning, benchmarking, and in-memory inspection records.

```sh
cd backend
py -m pip install -r requirements.txt
py app.py
```

The API is then available at `http://127.0.0.1:5000/api/health`.
