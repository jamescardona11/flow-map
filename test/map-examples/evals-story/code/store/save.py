def save_scores(run, scores):
    db.insert(run.id, scores)
