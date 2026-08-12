
def flatten_n_times(nested_list, n):
    for _ in range(n):
        # Glättet die Liste um genau eine Ebene
        nested_list = [item for sublist in nested_list for item in sublist]
    return nested_list