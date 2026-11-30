
import onnxruntime as ort


MODEL_THREADS = {
    "yolo_crack": 8,
    "mobilenetv2": 0,
    "unet": 0,
    "yolo_multiclass": 8,
    "efficientnetv2": 8
}


def create_optimized_session(model_path, model_name):

    options = ort.SessionOptions()

    options.graph_optimization_level = (
        ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    )

    options.execution_mode = (
        ort.ExecutionMode.ORT_SEQUENTIAL
    )

    threads = MODEL_THREADS.get(model_name, 0)

    if threads > 0:
        options.intra_op_num_threads = threads
        options.inter_op_num_threads = 1

    session = ort.InferenceSession(
        str(model_path),
        sess_options=options,
        providers=["CPUExecutionProvider"]
    )

    print(
        f"ONNX model loaded: {model_name} | "
        f"Threads: {threads if threads else 'Default'}"
    )

    return session
