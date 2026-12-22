export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function errorResponse(error) {
  if (error instanceof HttpError) {
    return Response.json({ message: error.message }, { status: error.status });
  }
  if (error && error.name === "ZodError") {
    return Response.json({ message: "Los datos enviados no son válidos." }, { status: 400 });
  }
  console.error(error);
  return Response.json({ message: "Ocurrió un problema en el servidor. Intenta de nuevo en un momento." }, { status: 500 });
}

export function notFound() {
  return new HttpError(404, "Not Found");
}
