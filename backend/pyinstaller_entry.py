import argparse
import os
import sys


def main():
    parser = argparse.ArgumentParser(description="moosik backend server")
    parser.add_argument("--host", default=os.getenv("MOOSIK_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.getenv("MOOSIK_PORT", "17890")))
    args = parser.parse_args()

    os.environ["MOOSIK_PORT"] = str(args.port)

    import uvicorn
    from app.main import app

    uvicorn.run(
        app,
        host=args.host,
        port=args.port,
        log_level=os.getenv("MOOSIK_LOG_LEVEL", "warning"),
        access_log=False,
    )


if __name__ == "__main__":
    if sys.platform == "win32":
        import multiprocessing
        multiprocessing.freeze_support()
    main()
