def replay_samples(run):
    return [product.answer(s) for s in run.samples]
